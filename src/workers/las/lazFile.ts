/**
 * LAZ file reader shared by LASLAZWorker and tests.
 *
 * The legacy worker only knew `decompress`; Potree's LAZLoader speaks
 * open/header/read/close. This module implements that protocol on top of copc's
 * Las API (laz-perf under the hood) and returns raw LAS point records, exactly
 * what LASDecoderWorker expects.
 */
import { Las } from 'copc';
import { getLazPerf } from './lazPerf.js';

/** Legacy Potree LAS header shape (see LASHeader in core/loader/LasLazLoader.ts). */
export interface LasHeader {
	pointsOffset: number;
	pointsFormatId: number;
	pointsStructSize: number;
	pointsCount: number;
	scale: number[];
	offset: number[];
	maxs: number[];
	mins: number[];
	versionMajor: number;
	versionMinor: number;
	versionAsString: string;
	pointDataRecordFormat: number;
	pointDataRecordLength: number;
}

export interface LazReadResult {
	buffer: ArrayBuffer;
	count: number;
	hasMoreData: boolean;
}

/** Fields of copc's `Las.Header.parse` result that this module consumes. */
export interface CopcLasHeader {
	pointDataOffset: number;
	pointDataRecordFormat: number;
	pointDataRecordLength: number;
	pointCount: number;
	scale: ArrayLike<number>;
	offset: ArrayLike<number>;
	min: ArrayLike<number>;
	max: ArrayLike<number>;
	majorVersion: number;
	minorVersion: number;
}

/** Point formats laz-perf (via copc) can decompress. */
const SUPPORTED_FORMATS = new Set([0, 1, 2, 3, 6, 7, 8]);

export function toLasHeader(header: CopcLasHeader): LasHeader {
	const format: number = header.pointDataRecordFormat;
	return {
		pointsOffset: header.pointDataOffset,
		pointsFormatId: format,
		pointsStructSize: header.pointDataRecordLength,
		pointsCount: header.pointCount,
		scale: [header.scale[0], header.scale[1], header.scale[2]],
		offset: [header.offset[0], header.offset[1], header.offset[2]],
		maxs: [header.max[0], header.max[1], header.max[2]],
		mins: [header.min[0], header.min[1], header.min[2]],
		versionMajor: header.majorVersion,
		versionMinor: header.minorVersion,
		versionAsString: `${header.majorVersion}.${header.minorVersion}`,
		pointDataRecordFormat: format,
		pointDataRecordLength: header.pointDataRecordLength,
	};
}

export function parseLazHeader(file: Uint8Array): LasHeader {
	const header = Las.Header.parse(file);
	if (!SUPPORTED_FORMATS.has(header.pointDataRecordFormat)) {
		throw new Error(
			`LAS point data record format ${header.pointDataRecordFormat} is not supported; ` +
			`laz-perf supports formats 0-3 and 6-8.`,
		);
	}
	return toLasHeader(header);
}

/**
 * Decompress a complete LAZ file to raw LAS point records. EPT nodes are also
 * complete LAZ files, so this is the single decompression path.
 */
export async function decompressLazFile(file: Uint8Array): Promise<Uint8Array> {
	const header = Las.Header.parse(file);
	if (!SUPPORTED_FORMATS.has(header.pointDataRecordFormat)) {
		throw new Error(
			`LAS point data record format ${header.pointDataRecordFormat} is not supported; ` +
			`laz-perf supports formats 0-3 and 6-8.`,
		);
	}
	const lazPerf = await getLazPerf();
	return Las.PointData.decompressFile(file, lazPerf);
}

export class LazFileSession {
	public readonly header: LasHeader;
	private points: Uint8Array | null;
	public readOffset = 0;

	private constructor(header: LasHeader, points: Uint8Array) {
		this.header = header;
		this.points = points;
	}

	static async open(file: ArrayBuffer | Uint8Array): Promise<LazFileSession> {
		const bytes = file instanceof Uint8Array ? file : new Uint8Array(file);
		const header = parseLazHeader(bytes);
		const points = await decompressLazFile(bytes);
		return new LazFileSession(header, points);
	}

	getHeader(): LasHeader {
		return this.header;
	}

	read(count: number, skip: number = 1): LazReadResult {
		const points = this.points;
		if (!points) throw new Error('LAZ file is closed');

		const { pointsCount, pointsStructSize } = this.header;
		const stride = Math.max(1, Math.floor(skip));
		const want = Math.max(0, Math.floor(count));
		const pointsToRead = Math.min(want * stride, pointsCount - this.readOffset);
		const pointsRead = Math.ceil(pointsToRead / stride);
		const out = new Uint8Array(pointsRead * pointsStructSize);

		for (let i = 0; i < pointsRead; i++) {
			const sourceIndex = this.readOffset + i * stride;
			out.set(
				points.subarray(sourceIndex * pointsStructSize, (sourceIndex + 1) * pointsStructSize),
				i * pointsStructSize,
			);
		}
		this.readOffset += pointsToRead;

		return {
			buffer: out.buffer,
			count: pointsRead,
			hasMoreData: this.readOffset < pointsCount,
		};
	}

	close(): void {
		this.points = null;
	}
}
