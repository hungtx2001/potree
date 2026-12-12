/**
 * Pure Potree 2.0 node decoder shared by DecoderWorker, the in-memory Blob
 * fallback (embeddedWorkers.ts generates its source from this function), and
 * tests. It must stay self-contained: no imports, no module-scope references,
 * only its argument and globals. embeddedWorkers relies on Function#toString().
 */

export interface Vec3Like {
	x: number;
	y: number;
	z: number;
}

export interface DecodeAttributeType {
	name: string;
	size: number;
}

export interface DecodePointAttribute {
	name: string;
	type: DecodeAttributeType;
	byteSize: number;
	numElements?: number;
	range?: [number, number];
	initialRange?: [number, number] | null;
}

export interface DecodePointAttributes {
	attributes: DecodePointAttribute[];
	vectors: Array<{ name: string; attributes: string[] }>;
}

export interface PotreeDecodeInput {
	buffer: ArrayBuffer;
	pointAttributes: DecodePointAttributes;
	scale: Vec3Like;
	name?: string;
	min: Vec3Like;
	max: Vec3Like;
	size: Vec3Like;
	offset: Vec3Like;
	numPoints: number;
}

export interface DecodedAttributeBuffer {
	buffer: ArrayBuffer;
	attribute: DecodePointAttribute;
	preciseBuffer?: Float64Array | Float32Array | Int8Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array;
	offset?: number;
	scale?: number;
}

export interface PotreeDecodedMessage {
	buffer: ArrayBuffer;
	attributeBuffers: Record<string, DecodedAttributeBuffer>;
	density: number;
	mean: [number, number, number];
	tightBoundingBox: { min: [number, number, number]; max: [number, number, number] };
}

export interface PotreeDecodeResult {
	message: PotreeDecodedMessage;
	transferables: ArrayBuffer[];
}

type TypedArrayConstructor =
	| Int8ArrayConstructor | Int16ArrayConstructor | Int32ArrayConstructor | Float32ArrayConstructor
	| Uint8ArrayConstructor | Uint16ArrayConstructor | Uint32ArrayConstructor | Float64ArrayConstructor;

export function decodePotreePoints(data: PotreeDecodeInput): PotreeDecodeResult {
	const { buffer, pointAttributes, scale, min, size, offset, numPoints } = data;

	const typedArrayMapping: Record<string, TypedArrayConstructor> = {
		int8: Int8Array,
		int16: Int16Array,
		int32: Int32Array,
		int64: Float64Array,
		uint8: Uint8Array,
		uint16: Uint16Array,
		uint32: Uint32Array,
		uint64: Float64Array,
		float: Float32Array,
		double: Float64Array,
	};

	const view = new DataView(buffer);
	const attributeBuffers: Record<string, DecodedAttributeBuffer> = {};
	let attributeOffset = 0;

	let bytesPerPoint = 0;
	for (const pointAttribute of pointAttributes.attributes) {
		bytesPerPoint += pointAttribute.byteSize;
	}

	const gridSize = 32;
	const grid = new Uint32Array(gridSize ** 3);
	const toIndex = (x: number, y: number, z: number): number => {
		// min is already subtracted from x/y/z.
		const dx = gridSize * x / size.x;
		const dy = gridSize * y / size.y;
		const dz = gridSize * z / size.z;

		const ix = Math.min(Math.trunc(dx), gridSize - 1);
		const iy = Math.min(Math.trunc(dy), gridSize - 1);
		const iz = Math.min(Math.trunc(dz), gridSize - 1);

		return ix + iy * gridSize + iz * gridSize * gridSize;
	};

	let numOccupiedCells = 0;
	for (const pointAttribute of pointAttributes.attributes) {
		if (['POSITION_CARTESIAN', 'position'].includes(pointAttribute.name)) {
			const buff = new ArrayBuffer(numPoints * 4 * 3);
			const positions = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				const pointOffset = j * bytesPerPoint;
				const x = view.getInt32(pointOffset + attributeOffset + 0, true) * scale.x + offset.x - min.x;
				const y = view.getInt32(pointOffset + attributeOffset + 4, true) * scale.y + offset.y - min.y;
				const z = view.getInt32(pointOffset + attributeOffset + 8, true) * scale.z + offset.z - min.z;

				const index = toIndex(x, y, z);
				if (grid[index]++ === 0) numOccupiedCells++;

				positions[3 * j + 0] = x;
				positions[3 * j + 1] = y;
				positions[3 * j + 2] = z;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if (['RGBA', 'rgba'].includes(pointAttribute.name)) {
			const buff = new ArrayBuffer(numPoints * 4);
			const colors = new Uint8Array(buff);

			for (let j = 0; j < numPoints; j++) {
				const pointOffset = j * bytesPerPoint;
				const r = view.getUint16(pointOffset + attributeOffset + 0, true);
				const g = view.getUint16(pointOffset + attributeOffset + 2, true);
				const b = view.getUint16(pointOffset + attributeOffset + 4, true);

				colors[4 * j + 0] = r > 255 ? r / 256 : r;
				colors[4 * j + 1] = g > 255 ? g / 256 : g;
				colors[4 * j + 2] = b > 255 ? b / 256 : b;
				colors[4 * j + 3] = 255;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else {
			const buff = new ArrayBuffer(numPoints * 4);
			const f32 = new Float32Array(buff);

			const TypedArray = typedArrayMapping[pointAttribute.type.name] ?? Float32Array;
			const preciseBuffer = new TypedArray(numPoints);

			let attrOffset = 0;
			let attrScale = 1;

			const getterMap: Record<string, (offset: number, littleEndian?: boolean) => number> = {
				int8: view.getInt8,
				int16: view.getInt16,
				int32: view.getInt32,
				uint8: view.getUint8,
				uint16: view.getUint16,
				uint32: view.getUint32,
				float: view.getFloat32,
				double: view.getFloat64,
			};
			const getter = getterMap[pointAttribute.type.name];
			if (!getter) {
				throw new Error(`Unsupported point attribute type: ${pointAttribute.type.name}`);
			}
			const boundGetter = getter.bind(view);

			// compute offset and scale to pack larger types into 32 bit floats
			if (pointAttribute.type.size > 4) {
				const range = pointAttribute.range;
				if (!range) throw new Error(`Missing range for 64-bit attribute ${pointAttribute.name}`);
				attrOffset = range[0];
				attrScale = 1 / (range[1] - range[0]);
			}

			for (let j = 0; j < numPoints; j++) {
				const pointOffset = j * bytesPerPoint;
				const value = boundGetter(pointOffset + attributeOffset, true);

				f32[j] = (value - attrOffset) * attrScale;
				preciseBuffer[j] = value;
			}

			attributeBuffers[pointAttribute.name] = {
				buffer: buff,
				preciseBuffer,
				attribute: pointAttribute,
				offset: attrOffset,
				scale: attrScale,
			};
		}

		attributeOffset += pointAttribute.byteSize;
	}

	const density = numOccupiedCells === 0 ? 0 : Math.trunc(numPoints / numOccupiedCells);

	{
		// add indices
		const buff = new ArrayBuffer(numPoints * 4);
		const indices = new Uint32Array(buff);
		for (let i = 0; i < numPoints; i++) {
			indices[i] = i;
		}
		attributeBuffers.INDICES = {
			buffer: buff,
			attribute: { name: 'INDICES', type: { name: 'uint32', size: 4 }, numElements: 1, byteSize: 4 },
		};
	}

	{
		// handle attribute vectors
		for (const vector of pointAttributes.vectors) {
			const { name, attributes } = vector;
			const numVectorElements = attributes.length;
			const bufferVec = new ArrayBuffer(numVectorElements * numPoints * 4);
			const f32 = new Float32Array(bufferVec);

			let iElement = 0;
			for (const sourceName of attributes) {
				const sourceBuffer = attributeBuffers[sourceName];
				const sourceOffset = sourceBuffer.offset ?? 0;
				const sourceScale = sourceBuffer.scale ?? 1;
				const sourceView = new DataView(sourceBuffer.buffer);

				for (let j = 0; j < numPoints; j++) {
					const value = sourceView.getFloat32(j * 4, true);
					f32[j * numVectorElements + iElement] = value / sourceScale + sourceOffset;
				}

				iElement++;
			}

			attributeBuffers[name] = {
				buffer: bufferVec,
				attribute: {
					name,
					type: { name: 'float', size: 4 },
					numElements: numVectorElements,
					byteSize: numVectorElements * 4,
				},
			};
		}
	}

	const mean: [number, number, number] = [0, 0, 0];
	const tightBoundingBox: { min: [number, number, number]; max: [number, number, number] } = {
		min: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
		max: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
	};
	const positionBuffer = attributeBuffers.POSITION_CARTESIAN ?? attributeBuffers.position;
	if (positionBuffer) {
		const positions = new Float32Array(positionBuffer.buffer);
		for (let i = 0; i < numPoints; i++) {
			for (let axis = 0; axis < 3; axis++) {
				const value = positions[3 * i + axis];
				mean[axis] += value / numPoints;
				tightBoundingBox.min[axis] = Math.min(tightBoundingBox.min[axis], value);
				tightBoundingBox.max[axis] = Math.max(tightBoundingBox.max[axis], value);
			}
		}
	}

	const message: PotreeDecodedMessage = {
		buffer,
		attributeBuffers,
		density,
		mean,
		tightBoundingBox,
	};

	const transferables: ArrayBuffer[] = [];
	for (const property in message.attributeBuffers) {
		transferables.push(message.attributeBuffers[property].buffer);
	}
	transferables.push(buffer);

	return { message, transferables };
}
