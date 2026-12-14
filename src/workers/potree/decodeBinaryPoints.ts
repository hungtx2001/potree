/**
 * Pure Potree 1.x binary node decoder shared by BinaryDecoderWorker, the
 * in-memory Blob fallback (embeddedWorkers.ts generates its source from this
 * function), and tests. It must stay self-contained: no imports, no
 * module-scope references. embeddedWorkers relies on Function#toString().
 */

export interface BinaryVec3Like {
	x: number;
	y: number;
	z: number;
}

export interface BinaryAttributeType {
	name: string;
	size: number;
}

export interface BinaryPointAttribute {
	name: string;
	type: BinaryAttributeType;
	byteSize: number;
	numElements?: number;
	range?: [number, number];
	initialRange?: [number, number] | null;
}

export interface BinaryPointAttributes {
	byteSize: number;
	attributes: BinaryPointAttribute[];
	vectors: Array<{ name: string; attributes: string[] }>;
}

export interface BinaryDecodeInput {
	buffer: ArrayBuffer;
	pointAttributes: BinaryPointAttributes;
	version: string;
	/** THREE.Vector3 in core, plain number[] in legacy messages. */
	offset: BinaryVec3Like | [number, number, number];
	scale: number;
	spacing?: number;
	hasChildren?: boolean;
	name?: string;
}

export interface BinaryDecodedAttributeBuffer {
	buffer: ArrayBuffer;
	attribute: BinaryPointAttribute;
	preciseBuffer?: Float64Array | Float32Array | Int8Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array;
	offset?: number;
	scale?: number;
}

export interface BinaryDecodedMessage {
	buffer: ArrayBuffer;
	mean: [number, number, number];
	attributeBuffers: Record<string, BinaryDecodedAttributeBuffer>;
	tightBoundingBox: { min: [number, number, number]; max: [number, number, number] };
}

export interface BinaryDecodeResult {
	message: BinaryDecodedMessage;
	transferables: ArrayBuffer[];
}

export function decodeBinaryPoints(data: BinaryDecodeInput): BinaryDecodeResult {
	const { buffer, pointAttributes, scale } = data;
	const nodeOffset = data.offset;
	const offsetFor = (axis: 0 | 1 | 2): number => {
		if (Array.isArray(nodeOffset)) return nodeOffset[axis];
		return axis === 0 ? nodeOffset.x : axis === 1 ? nodeOffset.y : nodeOffset.z;
	};

	const typedArrayMapping: Record<string, Float64ArrayConstructor | Int8ArrayConstructor | Int16ArrayConstructor | Int32ArrayConstructor | Uint8ArrayConstructor | Uint16ArrayConstructor | Uint32ArrayConstructor | Float32ArrayConstructor> = {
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

	const numPoints = Math.floor(buffer.byteLength / pointAttributes.byteSize);
	const view = new DataView(buffer);

	const dot = (data.version ?? '1.7').indexOf('.');
	const versionMajor = parseInt((data.version ?? '1.7').substring(0, dot === -1 ? (data.version ?? '1.7').length : dot), 10);
	const versionMinor = dot === -1 ? 0 : parseInt((data.version ?? '1.7').substring(dot + 1), 10);
	// Version#newerThan('1.3')
	const newerThan13 = versionMajor > 1 || (versionMajor === 1 && versionMinor > 3);

	const tightBoxMin: [number, number, number] = [
		Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY,
	];
	const tightBoxMax: [number, number, number] = [
		Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY,
	];
	const mean: [number, number, number] = [0, 0, 0];

	const attributeBuffers: Record<string, BinaryDecodedAttributeBuffer> = {};
	let inOffset = 0;

	for (const pointAttribute of pointAttributes.attributes) {
		if (pointAttribute.name === 'POSITION_CARTESIAN') {
			const buff = new ArrayBuffer(numPoints * 4 * 3);
			const positions = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				let x: number;
				let y: number;
				let z: number;

				if (newerThan13) {
					x = view.getUint32(inOffset + j * pointAttributes.byteSize + 0, true) * scale;
					y = view.getUint32(inOffset + j * pointAttributes.byteSize + 4, true) * scale;
					z = view.getUint32(inOffset + j * pointAttributes.byteSize + 8, true) * scale;
				} else {
					x = view.getFloat32(j * pointAttributes.byteSize + 0, true) + offsetFor(0);
					y = view.getFloat32(j * pointAttributes.byteSize + 4, true) + offsetFor(1);
					z = view.getFloat32(j * pointAttributes.byteSize + 8, true) + offsetFor(2);
				}

				positions[3 * j + 0] = x;
				positions[3 * j + 1] = y;
				positions[3 * j + 2] = z;

				mean[0] += x / numPoints;
				mean[1] += y / numPoints;
				mean[2] += z / numPoints;

				tightBoxMin[0] = Math.min(tightBoxMin[0], x);
				tightBoxMin[1] = Math.min(tightBoxMin[1], y);
				tightBoxMin[2] = Math.min(tightBoxMin[2], z);
				tightBoxMax[0] = Math.max(tightBoxMax[0], x);
				tightBoxMax[1] = Math.max(tightBoxMax[1], y);
				tightBoxMax[2] = Math.max(tightBoxMax[2], z);
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if (pointAttribute.name === 'rgba' || pointAttribute.name === 'COLOR_PACKED' || pointAttribute.name === 'RGBA') {
			const buff = new ArrayBuffer(numPoints * 4);
			const colors = new Uint8Array(buff);

			for (let j = 0; j < numPoints; j++) {
				const base = inOffset + j * pointAttributes.byteSize;
				colors[4 * j + 0] = view.getUint8(base + 0);
				colors[4 * j + 1] = view.getUint8(base + 1);
				colors[4 * j + 2] = view.getUint8(base + 2);
				const a = pointAttribute.byteSize >= 4 ? view.getUint8(base + 3) : 255;
				colors[4 * j + 3] = a === 0 ? 255 : a;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
			if (pointAttribute.name !== 'rgba') {
				attributeBuffers.rgba = { buffer: buff, attribute: pointAttribute };
			}
		} else if (pointAttribute.name === 'NORMAL_SPHEREMAPPED') {
			const buff = new ArrayBuffer(numPoints * 4 * 3);
			const normals = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				const base = inOffset + j * pointAttributes.byteSize;
				const bx = view.getUint8(base + 0);
				const by = view.getUint8(base + 1);

				const ex = bx / 255;
				const ey = by / 255;

				const nx = ex * 2 - 1;
				const ny = ey * 2 - 1;
				const nz = 1;
				const nw = -1;

				const l = (nx * (-nx)) + (ny * (-ny)) + (nz * (-nw));
				let x = nx * Math.sqrt(l);
				let y = ny * Math.sqrt(l);
				let z = l * 2 - 1;

				x = x * 2;
				y = y * 2;

				normals[3 * j + 0] = x;
				normals[3 * j + 1] = y;
				normals[3 * j + 2] = z;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if (pointAttribute.name === 'NORMAL_OCT16') {
			const buff = new ArrayBuffer(numPoints * 4 * 3);
			const normals = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				const base = inOffset + j * pointAttributes.byteSize;
				const bx = view.getUint8(base + 0);
				const by = view.getUint8(base + 1);

				const u = (bx / 255) * 2 - 1;
				const v = (by / 255) * 2 - 1;

				const z = 1 - Math.abs(u) - Math.abs(v);

				let x = 0;
				let y = 0;
				if (z >= 0) {
					x = u;
					y = v;
				} else {
					x = -(v / Math.sign(v) - 1) / Math.sign(u);
					y = -(u / Math.sign(u) - 1) / Math.sign(v);
				}

				const length = Math.sqrt(x * x + y * y + z * z);
				normals[3 * j + 0] = x / length;
				normals[3 * j + 1] = y / length;
				normals[3 * j + 2] = z / length;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if (pointAttribute.name === 'NORMAL') {
			const buff = new ArrayBuffer(numPoints * 4 * 3);
			const normals = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				const base = inOffset + j * pointAttributes.byteSize;
				normals[3 * j + 0] = view.getFloat32(base + 0, true);
				normals[3 * j + 1] = view.getFloat32(base + 4, true);
				normals[3 * j + 2] = view.getFloat32(base + 8, true);
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else {
			const buff = new ArrayBuffer(numPoints * 4);
			const f32 = new Float32Array(buff);

			const TypedArray = typedArrayMapping[pointAttribute.type.name] ?? Float32Array;
			const preciseBuffer = new TypedArray(numPoints);

			let min = Number.POSITIVE_INFINITY;
			let max = Number.NEGATIVE_INFINITY;
			let attrOffset = 0;
			let attrScale = 1;

			const getterMap: Record<string, (offset: number, littleEndian?: boolean) => number> = {
				int8: view.getInt8,
				int16: view.getInt16,
				int32: view.getInt32,
				int64: (offset) => Number(view.getBigInt64(offset, true)),
				uint8: view.getUint8,
				uint16: view.getUint16,
				uint32: view.getUint32,
				uint64: (offset) => Number(view.getBigUint64(offset, true)),
				float: view.getFloat32,
				double: view.getFloat64,
			};
			const getter = getterMap[pointAttribute.type.name];
			if (!getter) throw new Error(`Unsupported point attribute type: ${pointAttribute.type.name}`);
			const boundGetter = getter.bind(view);

			// compute offset and scale to pack larger types into 32 bit floats
			if (pointAttribute.type.size > 4) {
				for (let j = 0; j < numPoints; j++) {
					const value = boundGetter(inOffset + j * pointAttributes.byteSize, true);
					if (!Number.isNaN(value)) {
						min = Math.min(min, value);
						max = Math.max(max, value);
					}
				}

				if (pointAttribute.initialRange != null) {
					attrOffset = pointAttribute.initialRange[0];
					attrScale = 1 / (pointAttribute.initialRange[1] - pointAttribute.initialRange[0]);
				} else {
					attrOffset = min;
					attrScale = 1 / (max - min);
				}
			}

			for (let j = 0; j < numPoints; j++) {
				const value = boundGetter(inOffset + j * pointAttributes.byteSize, true);
				if (!Number.isNaN(value)) {
					min = Math.min(min, value);
					max = Math.max(max, value);
				}
				f32[j] = (value - attrOffset) * attrScale;
				preciseBuffer[j] = value;
			}

			pointAttribute.range = [min, max];

			attributeBuffers[pointAttribute.name] = {
				buffer: buff,
				preciseBuffer,
				attribute: pointAttribute,
				offset: attrOffset,
				scale: attrScale,
			};
		}

		inOffset += pointAttribute.byteSize;
	}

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
			const vecBuffer = new ArrayBuffer(numVectorElements * numPoints * 4);
			const f32 = new Float32Array(vecBuffer);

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
				buffer: vecBuffer,
				attribute: {
					name,
					type: { name: 'float', size: 4 },
					numElements: numVectorElements,
					byteSize: numVectorElements * 4,
				},
			};
		}
	}

	const message: BinaryDecodedMessage = {
		buffer,
		mean,
		attributeBuffers,
		tightBoundingBox: { min: tightBoxMin, max: tightBoxMax },
	};

	const transferables: ArrayBuffer[] = [];
	for (const property in message.attributeBuffers) {
		transferables.push(message.attributeBuffers[property].buffer);
	}
	transferables.push(buffer);

	return { message, transferables };
}
