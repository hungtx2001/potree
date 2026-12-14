import { describe, expect, it } from 'vitest';
import { Exporters, type ExportablePoint } from '../../src/core/tools/Exporters.js';

interface LasHeader {
	versionMajor: number;
	versionMinor: number;
	systemIdentifier: string;
	generatingSoftware: string;
	headerSize: number;
	offsetToPointData: number;
	numberOfVlrs: number;
	pointDataFormat: number;
	recordLength: number;
	numberOfPointRecords: number;
	pointsByReturn: number[];
	scale: [number, number, number];
	offset: [number, number, number];
	max: [number, number, number];
	min: [number, number, number];
}

interface LasPoint {
	x: number;
	y: number;
	z: number;
	intensity: number;
	returnNumber: number;
	numberOfReturns: number;
	classification: number;
	pointSourceID: number;
	red: number;
	green: number;
	blue: number;
}

/** Independent LAS 1.2 reader for point data record format 2. */
function parseLAS(buffer: ArrayBuffer): { header: LasHeader; points: LasPoint[] } {
	const view = new DataView(buffer);
	const bytes = new Uint8Array(buffer);

	const signature = String.fromCharCode(...bytes.subarray(0, 4));
	expect(signature).toBe('LASF');

	const readString = (offset: number, length: number): string => {
		let result = '';
		for (let i = 0; i < length; i++) {
			const code = bytes[offset + i];
			if (code === 0) break;
			result += String.fromCharCode(code);
		}
		return result;
	};

	const header: LasHeader = {
		versionMajor: bytes[24],
		versionMinor: bytes[25],
		systemIdentifier: readString(26, 32),
		generatingSoftware: readString(58, 32),
		headerSize: view.getUint16(94, true),
		offsetToPointData: view.getUint32(96, true),
		numberOfVlrs: view.getUint32(100, true),
		pointDataFormat: bytes[104],
		recordLength: view.getUint16(105, true),
		numberOfPointRecords: view.getUint32(107, true),
		pointsByReturn: Array.from({ length: 5 }, (_, i) => view.getUint32(111 + i * 4, true)),
		scale: [view.getFloat64(131, true), view.getFloat64(139, true), view.getFloat64(147, true)],
		offset: [view.getFloat64(155, true), view.getFloat64(163, true), view.getFloat64(171, true)],
		max: [view.getFloat64(179, true), view.getFloat64(195, true), view.getFloat64(211, true)],
		min: [view.getFloat64(187, true), view.getFloat64(203, true), view.getFloat64(219, true)],
	};

	expect(buffer.byteLength).toBe(header.headerSize + header.recordLength * header.numberOfPointRecords);

	const points: LasPoint[] = [];
	let offset = header.offsetToPointData;
	for (let i = 0; i < header.numberOfPointRecords; i++) {
		const flags = bytes[offset + 14];
		points.push({
			x: view.getInt32(offset + 0, true) * header.scale[0] + header.offset[0],
			y: view.getInt32(offset + 4, true) * header.scale[1] + header.offset[1],
			z: view.getInt32(offset + 8, true) * header.scale[2] + header.offset[2],
			intensity: view.getUint16(offset + 12, true),
			returnNumber: flags & 0b111,
			numberOfReturns: (flags >> 3) & 0b111,
			classification: bytes[offset + 15],
			pointSourceID: view.getUint16(offset + 18, true),
			red: view.getUint16(offset + 20, true),
			green: view.getUint16(offset + 22, true),
			blue: view.getUint16(offset + 24, true),
		});
		offset += header.recordLength;
	}

	return { header, points };
}

const samplePoints: ExportablePoint[] = [
	{ x: 100, y: 200, z: 300, intensity: 1000, classification: 2, color: [255, 0, 128], returnNumber: 1, numberOfReturns: 2, pointSourceID: 7 },
	{ x: 101.234, y: 199.5, z: 299.001, intensity: 2, returnNumber: 2, numberOfReturns: 2 },
];

describe('Exporters.toLAS', () => {
	it('writes a LAS 1.2 / point format 2 header with correct sizes and counts', () => {
		const { header, points } = parseLAS(Exporters.toLAS(samplePoints));

		expect(header.versionMajor).toBe(1);
		expect(header.versionMinor).toBe(2);
		expect(header.headerSize).toBe(227);
		expect(header.offsetToPointData).toBe(227);
		expect(header.numberOfVlrs).toBe(0);
		expect(header.pointDataFormat).toBe(2);
		expect(header.recordLength).toBe(28);
		expect(header.numberOfPointRecords).toBe(2);
		expect(header.pointsByReturn).toEqual([1, 1, 0, 0, 0]);
		expect(header.generatingSoftware).toContain('Potree');
		expect(points).toHaveLength(2);
	});

	it('derives scale and offset from the bounds and round-trips coordinates', () => {
		const { header, points } = parseLAS(Exporters.toLAS(samplePoints));

		expect(header.scale).toEqual([0.001, 0.001, 0.001]);
		expect(header.offset).toEqual([100, 199.5, 299.001]);
		expect(header.min).toEqual([100, 199.5, 299.001]);
		expect(header.max).toEqual([101.234, 200, 300]);

		for (let i = 0; i < samplePoints.length; i++) {
			expect(points[i].x).toBeCloseTo(samplePoints[i].x, 3);
			expect(points[i].y).toBeCloseTo(samplePoints[i].y, 3);
			expect(points[i].z).toBeCloseTo(samplePoints[i].z, 3);
		}
	});

	it('writes intensity, returns, classification, source id and 16-bit RGB', () => {
		const { points } = parseLAS(Exporters.toLAS(samplePoints));

		expect(points[0]).toMatchObject({
			intensity: 1000,
			returnNumber: 1,
			numberOfReturns: 2,
			classification: 2,
			pointSourceID: 7,
			red: 255 * 257,
			green: 0,
			blue: 128 * 257,
		});
		expect(points[1]).toMatchObject({ intensity: 2, returnNumber: 2, numberOfReturns: 2, classification: 0 });
	});

	it('preserves an explicitly supplied scale and offset', () => {
		const { header, points } = parseLAS(
			Exporters.toLAS(samplePoints, {
				scale: 0.01,
				offset: { x: 1000, y: 2000, z: 3000 },
				creationDayOfYear: 200,
				creationYear: 2026,
			})
		);

		expect(header.scale).toEqual([0.01, 0.01, 0.01]);
		expect(header.offset).toEqual([1000, 2000, 3000]);
		expect(points[0].x).toBeCloseTo(100, 2);
		expect(points[0].y).toBeCloseTo(200, 2);
		expect(points[0].z).toBeCloseTo(300, 2);
	});

	it('writes a valid header for an empty point set', () => {
		const buffer = Exporters.toLAS([]);
		const { header, points } = parseLAS(buffer);

		expect(buffer.byteLength).toBe(227);
		expect(header.numberOfPointRecords).toBe(0);
		expect(header.min).toEqual([0, 0, 0]);
		expect(header.max).toEqual([0, 0, 0]);
		expect(header.scale).toEqual([0.001, 0.001, 0.001]);
		expect(points).toHaveLength(0);
	});

	it('rejects non-finite coordinates and non-positive scales', () => {
		expect(() => Exporters.toLAS([{ x: Infinity, y: 0, z: 0 }])).toThrow(/non-finite/);
		expect(() => Exporters.toLAS(samplePoints, { scale: 0 })).toThrow(/positive/);
	});

	it('round-trips large absolute coordinates using the local minimum as offset', () => {
		const points: ExportablePoint[] = [
			{ x: 500000, y: 5000000, z: 100 },
			{ x: 500123.456, y: 5000004.321, z: 110.5 },
		];
		const { header, points: decoded } = parseLAS(Exporters.toLAS(points));

		expect(header.offset).toEqual([500000, 5000000, 100]);
		expect(header.scale).toEqual([0.001, 0.001, 0.001]);
		for (let i = 0; i < points.length; i++) {
			expect(decoded[i].x).toBeCloseTo(points[i].x, 3);
			expect(decoded[i].y).toBeCloseTo(points[i].y, 3);
			expect(decoded[i].z).toBeCloseTo(points[i].z, 3);
		}
	});

	it('refuses quantization that overflows int32 instead of writing corrupt coordinates', () => {
		expect(() =>
			Exporters.toLAS([{ x: 500000, y: 5000000, z: 100 }], {
				scale: 0.001,
				offset: { x: 0, y: 0, z: 0 },
			})
		).toThrow(/int32/);

		// A scale of 0.01 keeps the same coordinate representable.
		const { points } = parseLAS(
			Exporters.toLAS([{ x: 500000, y: 5000000, z: 100 }], {
				scale: 0.01,
				offset: { x: 0, y: 0, z: 0 },
			})
		);
		expect(points[0].y).toBeCloseTo(5000000, 2);
	});

	it('does not count returns 6-7 as first returns in the legacy header', () => {
		const { header } = parseLAS(
			Exporters.toLAS([
				{ x: 0, y: 0, z: 0, returnNumber: 1 },
				{ x: 0, y: 0, z: 0, returnNumber: 6 },
			])
		);
		expect(header.pointsByReturn).toEqual([1, 0, 0, 0, 0]);
	});
});
