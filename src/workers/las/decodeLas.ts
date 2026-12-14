/**
 * Pure LAS point-record decoder shared by LASDecoderWorker and tests.
 *
 * Only LAS 1.0-1.2 point formats 0-3 are supported, matching the reference
 * branch (`LASFile` in core/loader/LasLazLoader.ts rejects version > 1.2).
 * LAS 1.4 formats 6-10 throw a clear error instead of emitting garbage.
 */

export interface LasDecodeInput {
	buffer: ArrayBuffer;
	numPoints: number;
	pointSize: number;
	pointFormatID: number;
	scale: number[];
	offset: number[];
	/** Node minimum in world space; positions are returned relative to it. */
	mins: number[];
}

export interface LasDecodedMessage {
	position: ArrayBuffer;
	color: ArrayBuffer;
	intensity: ArrayBuffer;
	classification: ArrayBuffer;
	/** Bit-packed synthetic/key-point/withheld flags (bits 0-2), legacy formats 0-3. */
	classificationFlags: ArrayBuffer;
	returnNumber: ArrayBuffer;
	numberOfReturns: ArrayBuffer;
	pointSourceID: ArrayBuffer;
	gpsTime?: ArrayBuffer;
	gpsMeta?: { offset: number; range: number };
	indices: ArrayBuffer;
	mean: number[];
	tightBoundingBox: { min: number[]; max: number[] };
	ranges: Record<string, [number, number]>;
}

export interface LasDecodeResult {
	message: LasDecodedMessage;
	transferables: ArrayBuffer[];
}

interface FormatLayout {
	pointFormat: number;
	colorOffset: number | null;
	gpsOffset: number | null;
}

function layoutFor(pointFormatID: number): FormatLayout {
	switch (pointFormatID) {
		case 0: return { pointFormat: 0, colorOffset: null, gpsOffset: null };
		case 1: return { pointFormat: 1, colorOffset: null, gpsOffset: 20 };
		case 2: return { pointFormat: 2, colorOffset: 20, gpsOffset: null };
		case 3: return { pointFormat: 3, colorOffset: 28, gpsOffset: 20 };
		default:
			throw new Error(
				`LAS point format ${pointFormatID} is not supported by LASDecoderWorker; ` +
				'supported formats are 0-3 (LAS 1.0-1.2). LAS 1.4 formats 6-10 are not decoded by this worker.',
			);
	}
}

export function decodeLasPoints(input: LasDecodeInput): LasDecodeResult {
	const { buffer, pointSize, pointFormatID, scale, offset, mins } = input;
	const { colorOffset, gpsOffset } = layoutFor(pointFormatID);

	const available = Math.floor(buffer.byteLength / pointSize);
	const numPoints = Math.min(Math.max(0, Math.floor(input.numPoints)), available);
	const view = new DataView(buffer);

	const position = new ArrayBuffer(numPoints * 3 * 4);
	const color = new ArrayBuffer(numPoints * 4);
	const intensity = new ArrayBuffer(numPoints * 4);
	const classification = new ArrayBuffer(numPoints);
	const classificationFlags = new ArrayBuffer(numPoints);
	const returnNumber = new ArrayBuffer(numPoints);
	const numberOfReturns = new ArrayBuffer(numPoints);
	const pointSourceID = new ArrayBuffer(numPoints * 2);
	const indices = new ArrayBuffer(numPoints * 4);
	const gpsTime = gpsOffset === null ? undefined : new ArrayBuffer(numPoints * 4);
	const gpsTime64 = gpsOffset === null ? undefined : new Float64Array(numPoints);
	const gpsRange: [number, number] = [Infinity, -Infinity];

	const positions = new Float32Array(position);
	const colors = new Uint8Array(color);
	const intensities = new Float32Array(intensity);
	const classifications = new Uint8Array(classification);
	const classificationFlagBytes = new Uint8Array(classificationFlags);
	const returnNumbers = new Uint8Array(returnNumber);
	const numberOfReturnsArray = new Uint8Array(numberOfReturns);
	const pointSourceIDs = new Uint16Array(pointSourceID);
	const gpsTimeArray = gpsTime ? new Float32Array(gpsTime) : undefined;
	const indexArray = new Uint32Array(indices);

	const ranges: Record<string, [number, number]> = {
		intensity: [Infinity, -Infinity],
		classification: [Infinity, -Infinity],
		'return number': [Infinity, -Infinity],
		'number of returns': [Infinity, -Infinity],
		'source id': [Infinity, -Infinity],
	};
	const update = (range: [number, number], value: number) => {
		range[0] = Math.min(range[0], value);
		range[1] = Math.max(range[1], value);
	};

	const mean = [0, 0, 0];
	const tightBoundingBox = {
		min: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
		max: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
	};

	for (let i = 0; i < numPoints; i++) {
		const base = i * pointSize;
		const x = view.getInt32(base + 0, true) * scale[0] + offset[0] - mins[0];
		const y = view.getInt32(base + 4, true) * scale[1] + offset[1] - mins[1];
		const z = view.getInt32(base + 8, true) * scale[2] + offset[2] - mins[2];

		positions[3 * i + 0] = x;
		positions[3 * i + 1] = y;
		positions[3 * i + 2] = z;

		mean[0] += x / numPoints;
		mean[1] += y / numPoints;
		mean[2] += z / numPoints;

		tightBoundingBox.min[0] = Math.min(tightBoundingBox.min[0], x);
		tightBoundingBox.min[1] = Math.min(tightBoundingBox.min[1], y);
		tightBoundingBox.min[2] = Math.min(tightBoundingBox.min[2], z);
		tightBoundingBox.max[0] = Math.max(tightBoundingBox.max[0], x);
		tightBoundingBox.max[1] = Math.max(tightBoundingBox.max[1], y);
		tightBoundingBox.max[2] = Math.max(tightBoundingBox.max[2], z);

		const flags = view.getUint8(base + 14);
		const intensityValue = view.getUint16(base + 12, true);
		const returnValue = flags & 0b111;
		const countValue = (flags & 0b111000) >> 3;
		const classificationByte = view.getUint8(base + 15);
		// Legacy formats 0-3: class in bits 0-4, synthetic/key-point/withheld in bits 5-7.
		const classificationValue = classificationByte & 0b11111;
		classificationFlagBytes[i] = classificationByte >> 5;
		const sourceIdValue = view.getUint16(base + 18, true);

		intensities[i] = intensityValue;
		classifications[i] = classificationValue;
		returnNumbers[i] = returnValue;
		numberOfReturnsArray[i] = countValue;
		pointSourceIDs[i] = sourceIdValue;
		indexArray[i] = i;

		update(ranges.intensity, intensityValue);
		update(ranges.classification, classificationValue);
		update(ranges['return number'], returnValue);
		update(ranges['number of returns'], countValue);
		update(ranges['source id'], sourceIdValue);

		if (gpsTime64 && gpsTimeArray && gpsOffset !== null) {
			const value = view.getFloat64(base + gpsOffset, true);
			gpsTime64[i] = value;
			gpsRange[0] = Math.min(gpsRange[0], value);
			gpsRange[1] = Math.max(gpsRange[1], value);
		}

		if (colorOffset !== null) {
			const r = view.getUint16(base + colorOffset + 0, true);
			const g = view.getUint16(base + colorOffset + 2, true);
			const b = view.getUint16(base + colorOffset + 4, true);
			// LAS 1.2 colors are 16-bit; normalize to 8-bit when any channel exceeds 255.
			const normalize = r > 255 || g > 255 || b > 255 ? (c: number) => Math.floor(c / 256) : (c: number) => c;
			colors[4 * i + 0] = normalize(r);
			colors[4 * i + 1] = normalize(g);
			colors[4 * i + 2] = normalize(b);
		}
		colors[4 * i + 3] = 255;
	}

	let gpsMeta: { offset: number; range: number } | undefined;
	if (gpsTimeArray && gpsTime64 && Number.isFinite(gpsRange[0])) {
		for (let i = 0; i < numPoints; i++) {
			gpsTimeArray[i] = gpsTime64[i] - gpsRange[0];
		}
		gpsMeta = { offset: gpsRange[0], range: gpsRange[1] - gpsRange[0] };
		ranges['gps-time'] = [gpsRange[0], gpsRange[1]];
	}

	const message: LasDecodedMessage = {
		position,
		color,
		intensity,
		classification,
		classificationFlags,
		returnNumber,
		numberOfReturns,
		pointSourceID,
		gpsTime,
		gpsMeta,
		indices,
		mean,
		tightBoundingBox,
		ranges,
	};

	return {
		message,
		transferables: [
			position,
			color,
			intensity,
			classification,
			classificationFlags,
			returnNumber,
			numberOfReturns,
			pointSourceID,
			indices,
			...(gpsTime ? [gpsTime] : []),
		],
	};
}
