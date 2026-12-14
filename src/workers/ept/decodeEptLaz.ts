/**
 * Pure EPT/COPC LAZ chunk decoder shared by EptLaszipDecoderWorker and tests.
 * Decompresses with copc's laz-perf binding and converts LAS dimensions into
 * the attribute buffers the EPT loaders expect.
 */
import { Las } from 'copc';
import { getLazPerf } from '../las/lazPerf.js';

export type LasHeader = Las.Header;
export type LasExtraBytes = Las.ExtraBytes;

export interface EptLazInput {
	isFullFile: boolean;
	compressed: ArrayBuffer | Uint8Array;
	header: LasHeader;
	eb: LasExtraBytes[];
	pointCount: number;
	nodemin: number[];
}

export interface EptLazDecoded {
	position: ArrayBuffer;
	color: ArrayBuffer;
	intensity: ArrayBuffer;
	classification: ArrayBuffer;
	returnNumber: ArrayBuffer;
	numberOfReturns: ArrayBuffer;
	pointSourceId: ArrayBuffer;
	gpsTime: ArrayBuffer;
	gpsMeta: { offset: number; range: number };
	normal?: ArrayBuffer;
	extras?: Record<string, ArrayBuffer>;
	extraRanges?: Record<string, [number, number]>;
	indices: ArrayBuffer;
	mean: number[];
	tightBoundingBox: { min: number[]; max: number[] };
	ranges: Record<string, [number, number]>;
}

export interface EptLazDecodeResult {
	message: EptLazDecoded;
	transferables: ArrayBuffer[];
}

export async function decodeEptLazChunk(input: EptLazInput): Promise<EptLazDecodeResult> {
	const { isFullFile, header, eb, pointCount, nodemin } = input;
	const compressed = input.compressed instanceof Uint8Array
		? input.compressed
		: new Uint8Array(input.compressed);

	const { pointDataRecordFormat, pointDataRecordLength } = header;

	const lazPerf = await getLazPerf();
	const buffer = isFullFile
		? await Las.PointData.decompressFile(compressed, lazPerf)
		: await Las.PointData.decompressChunk(compressed, {
			pointDataRecordFormat,
			pointDataRecordLength,
			pointCount,
		}, lazPerf);

	const view = Las.View.create(buffer, header, eb);

	const position = new ArrayBuffer(pointCount * 3 * 4);
	const color = new ArrayBuffer(pointCount * 4);
	const intensity = new ArrayBuffer(pointCount * 4);
	const classification = new ArrayBuffer(pointCount);
	const returnNumber = new ArrayBuffer(pointCount);
	const numberOfReturns = new ArrayBuffer(pointCount);
	const pointSourceId = new ArrayBuffer(pointCount * 2);
	const gpsTime = new ArrayBuffer(pointCount * 4);
	const indices = new ArrayBuffer(pointCount * 4);
	const gpsTime64 = new Float64Array(pointCount);
	const color16 = new Uint16Array(pointCount * 3);
	const normalParts = ['NormalX', 'NormalY', 'NormalZ'];
	const hasNormal = normalParts.every((name) => view.dimensions?.[name]);
	const normal = hasNormal ? new ArrayBuffer(pointCount * 3 * 4) : undefined;
	const normalArray = normal ? new Float32Array(normal) : undefined;
	const extraNames = eb
		.map((extraByte) => extraByte.name)
		.filter((name) => name && !normalParts.includes(name) && view.dimensions?.[name]);
	const extras: Record<string, ArrayBuffer> = {};
	const extraRanges: Record<string, [number, number]> = {};
	const extraArrays: Record<string, Float32Array> = {};
	for (const name of extraNames) {
		const buffer = new ArrayBuffer(pointCount * 4);
		extras[name] = buffer;
		extraArrays[name] = new Float32Array(buffer);
		extraRanges[name] = [Infinity, -Infinity];
	}

	const positions = new Float32Array(position);
	const colors = new Uint8Array(color);
	const intensities = new Float32Array(intensity);
	const classifications = new Uint8Array(classification);
	const returnNumbers = new Uint8Array(returnNumber);
	const numberOfReturnsArray = new Uint8Array(numberOfReturns);
	const pointSourceIds = new Uint16Array(pointSourceId);
	const gpsTimes = new Float32Array(gpsTime);
	const indexArray = new Uint32Array(indices);

	const mean = [0, 0, 0];
	const ranges: Record<string, [number, number]> = {
		x: [Infinity, -Infinity],
		y: [Infinity, -Infinity],
		z: [Infinity, -Infinity],
		intensity: [Infinity, -Infinity],
		classification: [Infinity, -Infinity],
		returnNumber: [Infinity, -Infinity],
		numberOfReturns: [Infinity, -Infinity],
		pointSourceId: [Infinity, -Infinity],
		gpsTime: [Infinity, -Infinity],
		color: [Infinity, -Infinity],
	};
	const update = (range: [number, number], value: number) => {
		range[0] = Math.min(range[0], value);
		range[1] = Math.max(range[1], value);
	};

	const get = {
		x: view.getter('X'),
		y: view.getter('Y'),
		z: view.getter('Z'),
		intensity: view.getter('Intensity'),
		classification: view.getter('Classification'),
		returnNumber: view.getter('ReturnNumber'),
		numberOfReturns: view.getter('NumberOfReturns'),
		pointSourceId: view.getter('PointSourceId'),
		gpsTime: view.dimensions.GpsTime ? view.getter('GpsTime') : null,
		red: view.dimensions.Red ? view.getter('Red') : null,
		green: view.dimensions.Green ? view.getter('Green') : null,
		blue: view.dimensions.Blue ? view.getter('Blue') : null,
		normal: hasNormal ? normalParts.map((name) => view.getter(name)) : null,
		extras: Object.fromEntries(extraNames.map((name) => [name, view.getter(name)])),
	};

	for (let i = 0; i < pointCount; i++) {
		indexArray[i] = i;

		const x = get.x(i) - nodemin[0];
		const y = get.y(i) - nodemin[1];
		const z = get.z(i) - nodemin[2];

		positions[3 * i + 0] = x;
		positions[3 * i + 1] = y;
		positions[3 * i + 2] = z;

		mean[0] += x / pointCount;
		mean[1] += y / pointCount;
		mean[2] += z / pointCount;

		update(ranges.x, x);
		update(ranges.y, y);
		update(ranges.z, z);

		const intensityValue = get.intensity(i);
		intensities[i] = intensityValue;
		update(ranges.intensity, intensityValue);

		const returnValue = get.returnNumber(i);
		returnNumbers[i] = returnValue;
		update(ranges.returnNumber, returnValue);

		const numberOfReturnsValue = get.numberOfReturns(i);
		numberOfReturnsArray[i] = numberOfReturnsValue;
		update(ranges.numberOfReturns, numberOfReturnsValue);

		const classificationValue = get.classification(i);
		classifications[i] = classificationValue;
		update(ranges.classification, classificationValue);

		const pointSourceIdValue = get.pointSourceId(i);
		pointSourceIds[i] = pointSourceIdValue;
		update(ranges.pointSourceId, pointSourceIdValue);

		if (get.gpsTime) {
			const value = get.gpsTime(i);
			gpsTime64[i] = value;
			update(ranges.gpsTime, value);
		}

		if (get.red && get.green && get.blue) {
			const r = get.red(i);
			const g = get.green(i);
			const b = get.blue(i);
			// max only decides whether colors are 16-bit and need downscaling.
			update(ranges.color, Math.max(r, g, b));
			color16[3 * i + 0] = r;
			color16[3 * i + 1] = g;
			color16[3 * i + 2] = b;
		}
		if (normalArray && get.normal) {
			normalArray[3 * i + 0] = get.normal[0](i);
			normalArray[3 * i + 1] = get.normal[1](i);
			normalArray[3 * i + 2] = get.normal[2](i);
		}
		for (const name of extraNames) {
			const value = get.extras[name](i);
			extraArrays[name][i] = value;
			update(extraRanges[name], value);
		}
		colors[4 * i + 3] = 255;
	}

	// Normalize colors and GPS times only after all values are known.
	if (ranges.color[0] !== Infinity) {
		const normalize = ranges.color[1] > 255 ? (c: number) => Math.floor(c / 256) : (c: number) => c;
		ranges.color = [normalize(ranges.color[0]), normalize(ranges.color[1])];
		for (let i = 0; i < pointCount; i++) {
			colors[4 * i + 0] = normalize(color16[3 * i + 0]);
			colors[4 * i + 1] = normalize(color16[3 * i + 1]);
			colors[4 * i + 2] = normalize(color16[3 * i + 2]);
		}
	} else {
		ranges.color = [0, 0];
	}

	if (get.gpsTime) {
		for (let i = 0; i < pointCount; i++) {
			gpsTimes[i] = gpsTime64[i] - ranges.gpsTime[0];
		}
	} else {
		ranges.gpsTime = [0, 0];
	}

	const message: EptLazDecoded = {
		position,
		color,
		intensity,
		classification,
		returnNumber,
		numberOfReturns,
		pointSourceId,
		gpsTime,
		indices,
		mean,
		normal,
		extras: extraNames.length > 0 ? extras : undefined,
		extraRanges: extraNames.length > 0 ? extraRanges : undefined,
		tightBoundingBox: {
			min: [ranges.x[0], ranges.y[0], ranges.z[0]],
			max: [ranges.x[1], ranges.y[1], ranges.z[1]],
		},
		gpsMeta: {
			offset: ranges.gpsTime[0],
			range: ranges.gpsTime[1] - ranges.gpsTime[0],
		},
		ranges: {
			intensity: ranges.intensity,
			classification: ranges.classification,
			'return number': ranges.returnNumber,
			'number of returns': ranges.numberOfReturns,
			'source id': ranges.pointSourceId,
			'gps-time': ranges.gpsTime,
		},
	};

	return {
		message,
		transferables: [
			position, color, intensity, classification, returnNumber,
			numberOfReturns, pointSourceId, gpsTime, indices,
			...(normal ? [normal] : []),
			...Object.values(extras),
		],
	};
}
