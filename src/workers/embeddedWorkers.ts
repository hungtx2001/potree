/**
 * Self-contained in-memory Blob Worker factories for Potree
 * Enables 100% Zero-Config / Zero-404 / Offline / Cross-Origin point cloud decoding
 */

const DECODER_WORKER_CODE = `
const typedArrayMapping = {
	"int8":   Int8Array,
	"int16":  Int16Array,
	"int32":  Int32Array,
	"int64":  Float64Array,
	"uint8":  Uint8Array,
	"uint16": Uint16Array,
	"uint32": Uint32Array,
	"uint64": Float64Array,
	"float":  Float32Array,
	"double": Float64Array,
};

self.onmessage = function (event) {
	let {buffer, pointAttributes, scale, name, min, max, size, offset, numPoints} = event.data;
	let view = new DataView(buffer);
	let attributeBuffers = {};
	let attributeOffset = 0;

	let bytesPerPoint = 0;
	for (let pointAttribute of pointAttributes.attributes) {
		bytesPerPoint += pointAttribute.byteSize;
	}

	let gridSize = 32;
	let grid = new Uint32Array(gridSize ** 3);
	let toIndex = (x, y, z) => {
		let dx = gridSize * x / size.x;
		let dy = gridSize * y / size.y;
		let dz = gridSize * z / size.z;
		let ix = Math.min(parseInt(dx), gridSize - 1);
		let iy = Math.min(parseInt(dy), gridSize - 1);
		let iz = Math.min(parseInt(dz), gridSize - 1);
		return ix + iy * gridSize + iz * gridSize * gridSize;
	};

	let numOccupiedCells = 0;
	for (let pointAttribute of pointAttributes.attributes) {
		if(["POSITION_CARTESIAN", "position"].includes(pointAttribute.name)){
			let buff = new ArrayBuffer(numPoints * 4 * 3);
			let positions = new Float32Array(buff);
			for (let j = 0; j < numPoints; j++) {
				let pointOffset = j * bytesPerPoint;
				let x = (view.getInt32(pointOffset + attributeOffset + 0, true) * scale[0]) + offset[0] - min.x;
				let y = (view.getInt32(pointOffset + attributeOffset + 4, true) * scale[1]) + offset[1] - min.y;
				let z = (view.getInt32(pointOffset + attributeOffset + 8, true) * scale[2]) + offset[2] - min.z;
				let index = toIndex(x, y, z);
				if (grid[index]++ === 0) numOccupiedCells++;
				positions[3 * j + 0] = x;
				positions[3 * j + 1] = y;
				positions[3 * j + 2] = z;
			}
			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if(["RGBA", "rgba"].includes(pointAttribute.name)){
			let buff = new ArrayBuffer(numPoints * 4);
			let colors = new Uint8Array(buff);
			for (let j = 0; j < numPoints; j++) {
				let pointOffset = j * bytesPerPoint;
				let r = view.getUint16(pointOffset + attributeOffset + 0, true);
				let g = view.getUint16(pointOffset + attributeOffset + 2, true);
				let b = view.getUint16(pointOffset + attributeOffset + 4, true);
				colors[4 * j + 0] = r > 255 ? r / 256 : r;
				colors[4 * j + 1] = g > 255 ? g / 256 : g;
				colors[4 * j + 2] = b > 255 ? b / 256 : b;
				colors[4 * j + 3] = 255;
			}
			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else {
			let buff = new ArrayBuffer(numPoints * 4);
			let f32 = new Float32Array(buff);
			let TypedArray = typedArrayMapping[pointAttribute.type.name] || Float32Array;
			let preciseBuffer = new TypedArray(numPoints);
			let [attrOffset, attrScale] = [0, 1];
			const getterMap = {
				"int8": view.getInt8,
				"int16": view.getInt16,
				"int32": view.getInt32,
				"uint8": view.getUint8,
				"uint16": view.getUint16,
				"uint32": view.getUint32,
				"float": view.getFloat32,
				"double": view.getFloat64,
			};
			const getter = (getterMap[pointAttribute.type.name] || view.getFloat32).bind(view);
			if (pointAttribute.type.size > 4 && pointAttribute.range) {
				let [amin, amax] = pointAttribute.range;
				attrOffset = amin;
				attrScale = 1 / (amax - amin);
			}
			for (let j = 0; j < numPoints; j++) {
				let pointOffset = j * bytesPerPoint;
				let value = getter(pointOffset + attributeOffset, true);
				f32[j] = (value - attrOffset) * attrScale;
				preciseBuffer[j] = value;
			}
			attributeBuffers[pointAttribute.name] = { 
				buffer: buff,
				preciseBuffer: preciseBuffer,
				attribute: pointAttribute,
				offset: attrOffset,
				scale: attrScale,
			};
		}
		attributeOffset += pointAttribute.byteSize;
	}

	let occupancy = parseInt(numPoints / Math.max(1, numOccupiedCells));
	{
		let buff = new ArrayBuffer(numPoints * 4);
		let indices = new Uint32Array(buff);
		for (let i = 0; i < numPoints; i++) indices[i] = i;
		attributeBuffers["INDICES"] = { buffer: buff, attribute: { name: "INDICES", byteSize: 4 } };
	}

	if (pointAttributes.vectors) {
		for (let vector of pointAttributes.vectors) {
			let {name: vecName, attributes: vecAttrs} = vector;
			let numVectorElements = vecAttrs.length;
			let bufferVec = new ArrayBuffer(numVectorElements * numPoints * 4);
			let f32 = new Float32Array(bufferVec);
			let iElement = 0;
			for (let sourceName of vecAttrs) {
				let sourceBuffer = attributeBuffers[sourceName];
				if (!sourceBuffer) continue;
				let {offset: sOffset, scale: sScale} = sourceBuffer;
				let viewVec = new DataView(sourceBuffer.buffer);
				for (let j = 0; j < numPoints; j++) {
					let val = viewVec.getFloat32(j * 4, true);
					f32[j * numVectorElements + iElement] = (val / sScale) + sOffset;
				}
				iElement++;
			}
			attributeBuffers[vecName] = { 
				buffer: bufferVec, 
				attribute: { name: vecName, type: { ordinal: 1, name: "float", size: 4 }, numElements: numVectorElements, byteSize: numVectorElements * 4 },
			};
		}
	}

	let message = {
		buffer: buffer,
		attributeBuffers: attributeBuffers,
		density: occupancy,
	};
	let transferables = [];
	for (let prop in message.attributeBuffers) {
		transferables.push(message.attributeBuffers[prop].buffer);
	}
	transferables.push(buffer);
	self.postMessage(message, transferables);
};
`;

const BINARY_DECODER_WORKER_CODE = `
const typedArrayMapping = {
	"int8":   Int8Array,
	"int16":  Int16Array,
	"int32":  Int32Array,
	"int64":  Float64Array,
	"uint8":  Uint8Array,
	"uint16": Uint16Array,
	"uint32": Uint32Array,
	"uint64": Float64Array,
	"float":  Float32Array,
	"double": Float64Array,
};

self.onmessage = function (event) {
	let buffer = event.data.buffer;
	let pointAttributes = event.data.pointAttributes;
	let numPoints = buffer.byteLength / pointAttributes.byteSize;
	let view = new DataView(buffer);
	let versionStr = event.data.version || "1.4";
	let versionNum = parseFloat(versionStr);
	let nodeOffset = event.data.offset || [0, 0, 0];
	let scale = event.data.scale || 0.01;

	let tightBoxMin = [ Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY ];
	let tightBoxMax = [ Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY ];
	let mean = [0, 0, 0];

	let attributeBuffers = {};
	let inOffset = 0;
	for (let pointAttribute of pointAttributes.attributes) {
		if (pointAttribute.name === "POSITION_CARTESIAN") {
			let buff = new ArrayBuffer(numPoints * 4 * 3);
			let positions = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				let x, y, z;
				if (versionNum > 1.3) {
					x = (view.getUint32(inOffset + j * pointAttributes.byteSize + 0, true) * scale);
					y = (view.getUint32(inOffset + j * pointAttributes.byteSize + 4, true) * scale);
					z = (view.getUint32(inOffset + j * pointAttributes.byteSize + 8, true) * scale);
				} else {
					x = view.getFloat32(j * pointAttributes.byteSize + 0, true) + nodeOffset[0];
					y = view.getFloat32(j * pointAttributes.byteSize + 4, true) + nodeOffset[1];
					z = view.getFloat32(j * pointAttributes.byteSize + 8, true) + nodeOffset[2];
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
		} else if (pointAttribute.name === "rgba" || pointAttribute.name === "COLOR_PACKED" || pointAttribute.name === "RGBA") {
			let buff = new ArrayBuffer(numPoints * 4);
			let colors = new Uint8Array(buff);

			for (let j = 0; j < numPoints; j++) {
				colors[4 * j + 0] = view.getUint8(inOffset + j * pointAttributes.byteSize + 0);
				colors[4 * j + 1] = view.getUint8(inOffset + j * pointAttributes.byteSize + 1);
				colors[4 * j + 2] = view.getUint8(inOffset + j * pointAttributes.byteSize + 2);
				let a = pointAttribute.byteSize >= 4 ? view.getUint8(inOffset + j * pointAttributes.byteSize + 3) : 255;
				colors[4 * j + 3] = a === 0 ? 255 : a;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
			if (pointAttribute.name !== 'rgba') {
				attributeBuffers['rgba'] = { buffer: buff, attribute: pointAttribute };
			}
		} else if (pointAttribute.name === "NORMAL_SPHEREMAPPED") {
			let buff = new ArrayBuffer(numPoints * 4 * 3);
			let normals = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				let bx = view.getUint8(inOffset + j * pointAttributes.byteSize + 0);
				let by = view.getUint8(inOffset + j * pointAttributes.byteSize + 1);

				let ex = bx / 255;
				let ey = by / 255;

				let nx = ex * 2 - 1;
				let ny = ey * 2 - 1;
				let nz = 1;
				let nw = -1;

				let l = (nx * (-nx)) + (ny * (-ny)) + (nz * (-nw));
				nz = l;
				nx = nx * Math.sqrt(l);
				ny = ny * Math.sqrt(l);

				nx = nx * 2;
				ny = ny * 2;
				nz = nz * 2 - 1;

				normals[3 * j + 0] = nx;
				normals[3 * j + 1] = ny;
				normals[3 * j + 2] = nz;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if (pointAttribute.name === "NORMAL_OCT16") {
			let buff = new ArrayBuffer(numPoints * 4 * 3);
			let normals = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				let bx = view.getUint8(inOffset + j * pointAttributes.byteSize + 0);
				let by = view.getUint8(inOffset + j * pointAttributes.byteSize + 1);

				let u = (bx / 255) * 2 - 1;
				let v = (by / 255) * 2 - 1;

				let z = 1 - Math.abs(u) - Math.abs(v);

				let x = 0;
				let y = 0;
				if (z >= 0) {
					x = u;
					y = v;
				} else {
					x = -(v / Math.sign(v) - 1) / Math.sign(u);
					y = -(u / Math.sign(u) - 1) / Math.sign(v);
				}

				let length = Math.sqrt(x * x + y * y + z * z);
				x = x / length;
				y = y / length;
				z = z / length;
				
				normals[3 * j + 0] = x;
				normals[3 * j + 1] = y;
				normals[3 * j + 2] = z;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else if (pointAttribute.name === "NORMAL") {
			let buff = new ArrayBuffer(numPoints * 4 * 3);
			let normals = new Float32Array(buff);

			for (let j = 0; j < numPoints; j++) {
				let x = view.getFloat32(inOffset + j * pointAttributes.byteSize + 0, true);
				let y = view.getFloat32(inOffset + j * pointAttributes.byteSize + 4, true);
				let z = view.getFloat32(inOffset + j * pointAttributes.byteSize + 8, true);
				
				normals[3 * j + 0] = x;
				normals[3 * j + 1] = y;
				normals[3 * j + 2] = z;
			}

			attributeBuffers[pointAttribute.name] = { buffer: buff, attribute: pointAttribute };
		} else {
			let buff = new ArrayBuffer(numPoints * 4);
			let f32 = new Float32Array(buff);

			let TypedArray = (pointAttribute.type && typedArrayMapping[pointAttribute.type.name]) || Float32Array;
			let preciseBuffer = new TypedArray(numPoints);

			let [min, max] = [Infinity, -Infinity];
			let [offset, scale] = [0, 1];

			const getterMap = {
				"int8":   view.getInt8,
				"int16":  view.getInt16,
				"int32":  view.getInt32,
				"uint8":  view.getUint8,
				"uint16": view.getUint16,
				"uint32": view.getUint32,
				"float":  view.getFloat32,
				"double": view.getFloat64,
			};
			const typeName = pointAttribute.type ? pointAttribute.type.name : "float";
			const getter = (getterMap[typeName] || view.getFloat32).bind(view);

			if (pointAttribute.type && pointAttribute.type.size > 4) {
				for (let j = 0; j < numPoints; j++) {
					let value = getter(inOffset + j * pointAttributes.byteSize, true);
					if (!Number.isNaN(value)) {
						min = Math.min(min, value);
						max = Math.max(max, value);
					}
				}

				if (pointAttribute.initialRange != null) {
					offset = pointAttribute.initialRange[0];
					scale = 1 / (pointAttribute.initialRange[1] - pointAttribute.initialRange[0]);
				} else {
					offset = min;
					scale = 1 / (max - min);
				}
			}

			for (let j = 0; j < numPoints; j++) {
				let value = getter(inOffset + j * pointAttributes.byteSize, true);
				if (!Number.isNaN(value)) {
					min = Math.min(min, value);
					max = Math.max(max, value);
				}
				f32[j] = (value - offset) * scale;
				preciseBuffer[j] = value;
			}

			pointAttribute.range = [min, max];

			attributeBuffers[pointAttribute.name] = { 
				buffer: buff,
				preciseBuffer: preciseBuffer,
				attribute: pointAttribute,
				offset: offset,
				scale: scale,
			};
		}

		inOffset += pointAttribute.byteSize;
	}

	{ // add indices
		let buff = new ArrayBuffer(numPoints * 4);
		let indices = new Uint32Array(buff);
		for (let i = 0; i < numPoints; i++) {
			indices[i] = i;
		}
		attributeBuffers["INDICES"] = { buffer: buff, attribute: { name: "INDICES", byteSize: 4 } };
	}

	if (pointAttributes.vectors) {
		for (let vector of pointAttributes.vectors) {
			let {name: vecName, attributes: vecAttrs} = vector;
			let numVectorElements = vecAttrs.length;
			let bufferVec = new ArrayBuffer(numVectorElements * numPoints * 4);
			let f32 = new Float32Array(bufferVec);
			let iElement = 0;
			for (let sourceName of vecAttrs) {
				let sourceBuffer = attributeBuffers[sourceName];
				if (!sourceBuffer) continue;
				let {offset: sOffset, scale: sScale} = sourceBuffer;
				let viewVec = new DataView(sourceBuffer.buffer);
				for (let j = 0; j < numPoints; j++) {
					let val = viewVec.getFloat32(j * 4, true);
					f32[j * numVectorElements + iElement] = (val / sScale) + sOffset;
				}
				iElement++;
			}
			attributeBuffers[vecName] = { 
				buffer: bufferVec, 
				attribute: { name: vecName, type: { ordinal: 1, name: "float", size: 4 }, numElements: numVectorElements, byteSize: numVectorElements * 4 },
			};
		}
	}

	let message = {
		buffer: buffer,
		mean: mean,
		attributeBuffers: attributeBuffers,
		tightBoundingBox: { min: tightBoxMin, max: tightBoxMax },
	};

	let transferables = [];
	for (let prop in message.attributeBuffers) {
		transferables.push(message.attributeBuffers[prop].buffer);
	}
	transferables.push(buffer);
	self.postMessage(message, transferables);
};
`;

let decoderBlobUrl: string | null = null;
let binaryDecoderBlobUrl: string | null = null;

export function createBlobDecoderWorker(): Worker | null {
	if (typeof window === 'undefined' || typeof Blob === 'undefined' || typeof Worker === 'undefined') {
		return null;
	}
	try {
		if (!decoderBlobUrl) {
			const blob = new Blob([DECODER_WORKER_CODE], { type: 'application/javascript' });
			decoderBlobUrl = URL.createObjectURL(blob);
		}
		return new Worker(decoderBlobUrl);
	} catch (e) {
		console.warn('[Potree] Could not create Blob worker fallback:', e);
		return null;
	}
}

export function createBlobBinaryDecoderWorker(): Worker | null {
	if (typeof window === 'undefined' || typeof Blob === 'undefined' || typeof Worker === 'undefined') {
		return null;
	}
	try {
		if (!binaryDecoderBlobUrl) {
			const blob = new Blob([BINARY_DECODER_WORKER_CODE], { type: 'application/javascript' });
			binaryDecoderBlobUrl = URL.createObjectURL(blob);
		}
		return new Worker(binaryDecoderBlobUrl);
	} catch (e) {
		console.warn('[Potree] Could not create BinaryDecoderWorker Blob worker fallback:', e);
		return null;
	}
}
