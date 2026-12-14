/**
 * Pure EPT node decoder shared by EptBinaryDecoderWorker / EptZstandardDecoderWorker
 * and by the vitest suite. No DOM, no worker globals: callers post the result.
 */

export interface EptDimension {
	name: string;
	type: 'signed' | 'unsigned' | 'float';
	size: number;
	/** Per-dimension quantization, present on EPT X/Y/Z dimensions. */
	scale?: number;
	offset?: number;
}

export type EptScaleOffset = [number, number, number] | { x: number; y: number; z: number };

export interface EptDecodeOptions {
	buffer: ArrayBuffer | Uint8Array;
	schema: EptDimension[];
	scale?: EptScaleOffset;
	offset?: EptScaleOffset;
	/** Node minimum in world coordinates; positions are returned relative to it. */
	mins?: number[];
}

const EPT_STANDARD_DIMENSIONS = new Set([
	'X', 'Y', 'Z',
	'Intensity', 'Classification', 'ReturnNumber', 'NumberOfReturns', 'PointSourceId',
	'GpsTime', 'Red', 'Green', 'Blue',
	'NormalX', 'NormalY', 'NormalZ',
]);

export interface EptDecodedMessage {
	numPoints: number;
	tightBoundingBox: { min: number[]; max: number[] };
	mean: number[];
	position?: ArrayBuffer;
	color?: ArrayBuffer;
	intensity?: ArrayBuffer;
	classification?: ArrayBuffer;
	returnNumber?: ArrayBuffer;
	numberOfReturns?: ArrayBuffer;
	pointSourceId?: ArrayBuffer;
	gpsTime?: ArrayBuffer;
	gpsMeta?: { offset: number; range: number };
	normal?: ArrayBuffer;
	/** Extra dimensions keyed by their schema name; raw float32 values. */
	extras?: Record<string, ArrayBuffer>;
	extraRanges?: Record<string, [number, number]>;
	indices: ArrayBuffer;
}

export interface EptDecodeResult {
	message: EptDecodedMessage;
	transferables: ArrayBuffer[];
}

function axis(value: EptScaleOffset | undefined, index: number, fallback: number): number {
	if (value === undefined || value === null) return fallback;
	if (Array.isArray(value)) {
		const v = value[index];
		return typeof v === 'number' ? v : fallback;
	}
	const v = index === 0 ? value.x : index === 1 ? value.y : value.z;
	return typeof v === 'number' ? v : fallback;
}

export function decodeEpt(options: EptDecodeOptions): EptDecodeResult {
	const { schema, mins = [0, 0, 0] } = options;
	const bytes = options.buffer instanceof Uint8Array ? options.buffer : new Uint8Array(options.buffer);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

	const dimensions: Record<string, EptDimension> = {};
	for (const dim of schema) dimensions[dim.name] = dim;

	const dimOffset = (name: string): number | undefined => {
		let off = 0;
		for (const dim of schema) {
			if (dim.name === name) return off;
			off += dim.size;
		}
		return undefined;
	};

	const getExtractor = (name: string): ((p: number) => number) => {
		const off = dimOffset(name);
		if (off === undefined) throw new Error(`Missing dimension ${name}`);
		const dim = dimensions[name];

		if (dim.type === 'signed') {
			switch (dim.size) {
				case 1: return (p) => view.getInt8(p + off);
				case 2: return (p) => view.getInt16(p + off, true);
				case 4: return (p) => view.getInt32(p + off, true);
				case 8: return (p) => Number(view.getBigInt64(p + off, true));
			}
		}
		if (dim.type === 'unsigned') {
			switch (dim.size) {
				case 1: return (p) => view.getUint8(p + off);
				case 2: return (p) => view.getUint16(p + off, true);
				case 4: return (p) => view.getUint32(p + off, true);
				case 8: return (p) => Number(view.getBigUint64(p + off, true));
			}
		}
		if (dim.type === 'float') {
			switch (dim.size) {
				case 4: return (p) => view.getFloat32(p + off, true);
				case 8: return (p) => view.getFloat64(p + off, true);
			}
		}

		throw new Error(`Invalid dimension specification for ${name}: ${JSON.stringify(dim)}`);
	};

	// Explicit scale/offset (legacy message) wins; otherwise use the per-dimension
	// values from ept.json, which is what EPT binary/zstd nodes actually store.
	const scaleFor = (name: string, index: number): number => {
		if (options.scale !== undefined) return axis(options.scale, index, 1);
		const dim = dimensions[name];
		return typeof dim?.scale === 'number' ? dim.scale : 1;
	};
	const offsetFor = (name: string, index: number): number => {
		if (options.offset !== undefined) return axis(options.offset, index, 0);
		const dim = dimensions[name];
		return typeof dim?.offset === 'number' ? dim.offset : 0;
	};

	const pointSize = schema.reduce((p, c) => p + c.size, 0);
	if (pointSize <= 0) throw new Error('EPT schema has zero point size');
	const numPoints = Math.floor(bytes.byteLength / pointSize);

	const mean = [0, 0, 0];
	const bounds = {
		min: [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE],
		max: [-Number.MAX_VALUE, -Number.MAX_VALUE, -Number.MAX_VALUE],
	};

	let position: ArrayBuffer | undefined;
	let color: ArrayBuffer | undefined;
	let intensity: ArrayBuffer | undefined;
	let classification: ArrayBuffer | undefined;
	let returnNumber: ArrayBuffer | undefined;
	let numberOfReturns: ArrayBuffer | undefined;
	let pointSourceId: ArrayBuffer | undefined;
	let gpsTime: ArrayBuffer | undefined;
	let normal: ArrayBuffer | undefined;

	let xyz: Float32Array | undefined;
	let rgb: Uint8Array | undefined;
	let intensityArray: Float32Array | undefined;
	let classificationArray: Uint8Array | undefined;
	let returnNumberArray: Uint8Array | undefined;
	let numberOfReturnsArray: Uint8Array | undefined;
	let pointSourceIdArray: Uint16Array | undefined;
	let gpsTimeRaw: Float64Array | undefined;
	let normalArray: Float32Array | undefined;
	const extraArrays: Record<string, Float32Array> = {};
	const gpsRange: [number, number] = [Infinity, -Infinity];
	const knownExtraRanges: Record<string, [number, number]> = {};

	let xExtractor: ((p: number) => number) | undefined;
	let yExtractor: ((p: number) => number) | undefined;
	let zExtractor: ((p: number) => number) | undefined;
	let rgbExtractor: Array<(p: number) => number> | undefined;
	let intensityExtractor: ((p: number) => number) | undefined;
	let classificationExtractor: ((p: number) => number) | undefined;
	let returnNumberExtractor: ((p: number) => number) | undefined;
	let numberOfReturnsExtractor: ((p: number) => number) | undefined;
	let pointSourceIdExtractor: ((p: number) => number) | undefined;
	let gpsTimeExtractor: ((p: number) => number) | undefined;
	const normalExtractors: Array<(p: number) => number> = [];
	const extraExtractors: Record<string, (p: number) => number> = {};
	let twoByteColor = false;

	if (dimensions.X && dimensions.Y && dimensions.Z) {
		position = new ArrayBuffer(numPoints * 4 * 3);
		xyz = new Float32Array(position);
		xExtractor = getExtractor('X');
		yExtractor = getExtractor('Y');
		zExtractor = getExtractor('Z');
	}

	if (dimensions.Red && dimensions.Green && dimensions.Blue) {
		color = new ArrayBuffer(numPoints * 4);
		rgb = new Uint8Array(color);
		rgbExtractor = [getExtractor('Red'), getExtractor('Green'), getExtractor('Blue')];

		for (let i = 0; i < numPoints && !twoByteColor; ++i) {
			const pos = i * pointSize;
			if (rgbExtractor[0](pos) > 255 || rgbExtractor[1](pos) > 255 || rgbExtractor[2](pos) > 255) {
				twoByteColor = true;
			}
		}
	}

	if (dimensions.Intensity) {
		intensity = new ArrayBuffer(numPoints * 4);
		intensityArray = new Float32Array(intensity);
		intensityExtractor = getExtractor('Intensity');
	}
	if (dimensions.Classification) {
		classification = new ArrayBuffer(numPoints);
		classificationArray = new Uint8Array(classification);
		classificationExtractor = getExtractor('Classification');
	}
	if (dimensions.ReturnNumber) {
		returnNumber = new ArrayBuffer(numPoints);
		returnNumberArray = new Uint8Array(returnNumber);
		returnNumberExtractor = getExtractor('ReturnNumber');
	}
	if (dimensions.NumberOfReturns) {
		numberOfReturns = new ArrayBuffer(numPoints);
		numberOfReturnsArray = new Uint8Array(numberOfReturns);
		numberOfReturnsExtractor = getExtractor('NumberOfReturns');
	}
	if (dimensions.PointSourceId) {
		pointSourceId = new ArrayBuffer(numPoints * 2);
		pointSourceIdArray = new Uint16Array(pointSourceId);
		pointSourceIdExtractor = getExtractor('PointSourceId');
	}
	if (dimensions.GpsTime) {
		gpsTime = new ArrayBuffer(numPoints * 4);
		gpsTimeRaw = new Float64Array(numPoints);
		gpsTimeExtractor = getExtractor('GpsTime');
	}
	if (dimensions.NormalX && dimensions.NormalY && dimensions.NormalZ) {
		normal = new ArrayBuffer(numPoints * 3 * 4);
		normalArray = new Float32Array(normal);
		normalExtractors.push(
			getExtractor('NormalX'),
			getExtractor('NormalY'),
			getExtractor('NormalZ'),
		);
	}
	for (const dim of schema) {
		if (EPT_STANDARD_DIMENSIONS.has(dim.name)) continue;
		extraArrays[dim.name] = new Float32Array(numPoints);
		extraExtractors[dim.name] = getExtractor(dim.name);
		knownExtraRanges[dim.name] = [Infinity, -Infinity];
	}

	const xScale = scaleFor('X', 0), yScale = scaleFor('Y', 1), zScale = scaleFor('Z', 2);
	const xOffset = offsetFor('X', 0), yOffset = offsetFor('Y', 1), zOffset = offsetFor('Z', 2);

	for (let i = 0; i < numPoints; ++i) {
		const pos = i * pointSize;

		if (xyz && xExtractor && yExtractor && zExtractor) {
			const x = xExtractor(pos) * xScale + xOffset - mins[0];
			const y = yExtractor(pos) * yScale + yOffset - mins[1];
			const z = zExtractor(pos) * zScale + zOffset - mins[2];

			mean[0] += x / numPoints;
			mean[1] += y / numPoints;
			mean[2] += z / numPoints;

			bounds.min[0] = Math.min(bounds.min[0], x);
			bounds.min[1] = Math.min(bounds.min[1], y);
			bounds.min[2] = Math.min(bounds.min[2], z);
			bounds.max[0] = Math.max(bounds.max[0], x);
			bounds.max[1] = Math.max(bounds.max[1], y);
			bounds.max[2] = Math.max(bounds.max[2], z);

			xyz[3 * i + 0] = x;
			xyz[3 * i + 1] = y;
			xyz[3 * i + 2] = z;
		}

		if (rgb && rgbExtractor) {
			let r = rgbExtractor[0](pos);
			let g = rgbExtractor[1](pos);
			let b = rgbExtractor[2](pos);
			if (twoByteColor) {
				r = Math.floor(r / 256);
				g = Math.floor(g / 256);
				b = Math.floor(b / 256);
			}
			rgb[4 * i + 0] = r;
			rgb[4 * i + 1] = g;
			rgb[4 * i + 2] = b;
			rgb[4 * i + 3] = 255;
		}

		if (intensityArray && intensityExtractor) intensityArray[i] = intensityExtractor(pos);
		if (classificationArray && classificationExtractor) classificationArray[i] = classificationExtractor(pos);
		if (returnNumberArray && returnNumberExtractor) returnNumberArray[i] = returnNumberExtractor(pos);
		if (numberOfReturnsArray && numberOfReturnsExtractor) numberOfReturnsArray[i] = numberOfReturnsExtractor(pos);
		if (pointSourceIdArray && pointSourceIdExtractor) pointSourceIdArray[i] = pointSourceIdExtractor(pos);
		if (gpsTimeRaw && gpsTimeExtractor) {
			const value = gpsTimeExtractor(pos);
			gpsTimeRaw[i] = value;
			gpsRange[0] = Math.min(gpsRange[0], value);
			gpsRange[1] = Math.max(gpsRange[1], value);
		}
		if (normalArray) {
			normalArray[3 * i + 0] = normalExtractors[0](pos);
			normalArray[3 * i + 1] = normalExtractors[1](pos);
			normalArray[3 * i + 2] = normalExtractors[2](pos);
		}
		for (const name in extraArrays) {
			const value = extraExtractors[name](pos);
			extraArrays[name][i] = value;
			const range = knownExtraRanges[name];
			range[0] = Math.min(range[0], value);
			range[1] = Math.max(range[1], value);
		}
	}

	const indices = new ArrayBuffer(numPoints * 4);
	const indexArray = new Uint32Array(indices);
	for (let i = 0; i < numPoints; ++i) indexArray[i] = i;

	let gpsMeta: { offset: number; range: number } | undefined;
	const gpsTimeArray = gpsTime ? new Float32Array(gpsTime) : undefined;
	if (gpsTimeArray && gpsTimeRaw && Number.isFinite(gpsRange[0])) {
		for (let i = 0; i < numPoints; i++) {
			gpsTimeArray[i] = gpsTimeRaw[i] - gpsRange[0];
		}
		gpsMeta = { offset: gpsRange[0], range: gpsRange[1] - gpsRange[0] };
	}
	const extraBuffers: Record<string, ArrayBuffer> = {};
	const extraRanges: Record<string, [number, number]> = {};
	for (const name in extraArrays) {
		extraBuffers[name] = extraArrays[name].buffer as ArrayBuffer;
		const range = knownExtraRanges[name];
		extraRanges[name] = Number.isFinite(range[0]) ? [range[0], range[1]] : [0, 0];
	}

	const message: EptDecodedMessage = {
		numPoints,
		tightBoundingBox: bounds,
		mean,
		position,
		color,
		intensity,
		classification,
		returnNumber,
		numberOfReturns,
		pointSourceId,
		gpsTime,
		gpsMeta,
		normal,
		extras: Object.keys(extraBuffers).length > 0 ? extraBuffers : undefined,
		extraRanges: Object.keys(extraRanges).length > 0 ? extraRanges : undefined,
		indices,
	};

	const transferables = [
		message.position,
		message.color,
		message.intensity,
		message.classification,
		message.returnNumber,
		message.numberOfReturns,
		message.pointSourceId,
		message.gpsTime,
		message.normal,
		...(message.extras ? Object.values(message.extras) : []),
		message.indices,
	].filter((b): b is ArrayBuffer => b !== undefined);

	return { message, transferables };
}
