import * as THREE from 'three';
import { Version } from '../utils/Version.js';
import { XHRFactory } from '../utils/XHRFactory.js';
import { workerPool, runtime } from '../runtime/runtime.js';
import { failNodeLoading } from './loadError.js';
import { PointAttribute, PointAttributes, PointAttributeTypes } from './PointAttributes.js';
import { decodeLegacyClassificationByte, type LasClassificationFlags } from '../utils/lasClassification.js';

export interface LASPoint {
	position: [number, number, number];
	intensity: number;
	classification: number;
	classificationFlags?: LasClassificationFlags;
	color?: [number, number, number];
}

/** Legacy formats 0-3 keep the class in bits 0-4 and flags in bits 5-7 of byte 15. */
function readLegacyClassification(dv: DataView): { classification: number; classificationFlags: LasClassificationFlags } {
	const { classification, flags } = decodeLegacyClassificationByte(dv.getUint8(15));
	return { classification, classificationFlags: flags };
}

const pointFormatReaders: Record<number, (dv: DataView) => LASPoint> = {
	0: (dv: DataView) => ({
		position: [dv.getInt32(0, true), dv.getInt32(4, true), dv.getInt32(8, true)],
		intensity: dv.getUint16(12, true),
		...readLegacyClassification(dv)
	}),
	1: (dv: DataView) => ({
		position: [dv.getInt32(0, true), dv.getInt32(4, true), dv.getInt32(8, true)],
		intensity: dv.getUint16(12, true),
		...readLegacyClassification(dv)
	}),
	2: (dv: DataView) => ({
		position: [dv.getInt32(0, true), dv.getInt32(4, true), dv.getInt32(8, true)],
		intensity: dv.getUint16(12, true),
		...readLegacyClassification(dv),
		color: [dv.getUint16(20, true), dv.getUint16(22, true), dv.getUint16(24, true)]
	}),
	3: (dv: DataView) => ({
		position: [dv.getInt32(0, true), dv.getInt32(4, true), dv.getInt32(8, true)],
		intensity: dv.getUint16(12, true),
		...readLegacyClassification(dv),
		color: [dv.getUint16(28, true), dv.getUint16(30, true), dv.getUint16(32, true)]
	})
};

function readAs(buf: ArrayBuffer, Type: any, offset: number, count: number = 1): any {
	const sub = buf.slice(offset, offset + Type.BYTES_PER_ELEMENT * count);
	const r = new Type(sub);
	if (count === 1) return r[0];
	return Array.from(r);
}

export interface LASHeader {
	pointsOffset: number;
	pointsFormatId: number;
	pointsStructSize: number;
	pointsCount: number;
	scale: [number, number, number];
	offset: [number, number, number];
	maxs: [number, number, number];
	mins: [number, number, number];
	totalRead?: number;
	versionAsString?: string;
	isCompressed?: boolean;
}

function parseLASHeader(arraybuffer: ArrayBuffer): LASHeader {
	const pointsOffset = readAs(arraybuffer, Uint32Array, 32 * 3);
	const pointsFormatId = readAs(arraybuffer, Uint8Array, 32 * 3 + 8);
	const pointsStructSize = readAs(arraybuffer, Uint16Array, 32 * 3 + 8 + 1);
	const pointsCount = readAs(arraybuffer, Uint32Array, 32 * 3 + 11);

	let start = 32 * 3 + 35;
	const scale = readAs(arraybuffer, Float64Array, start, 3);
	start += 24;
	const offset = readAs(arraybuffer, Float64Array, start, 3);
	start += 24;

	const bounds = readAs(arraybuffer, Float64Array, start, 6);
	const maxs: [number, number, number] = [bounds[0], bounds[2], bounds[4]];
	const mins: [number, number, number] = [bounds[1], bounds[3], bounds[5]];

	return {
		pointsOffset,
		pointsFormatId,
		pointsStructSize,
		pointsCount,
		scale,
		offset,
		maxs,
		mins
	};
}

export class LASLoader {
	arraybuffer: ArrayBuffer | null;
	readOffset: number = 0;
	header: LASHeader | null = null;

	constructor(arraybuffer: ArrayBuffer) {
		this.arraybuffer = arraybuffer;
	}

	async open(): Promise<void> {
		this.readOffset = 0;
	}

	async getHeader(): Promise<LASHeader> {
		this.header = parseLASHeader(this.arraybuffer!);
		return this.header;
	}

	async readData(count: number, _offset?: number, skip: number = 1): Promise<{ buffer: ArrayBuffer; count: number; hasMoreData: boolean }> {
		if (!this.header || !this.arraybuffer) {
			throw new Error('Cannot start reading data till a header request is issued');
		}

		if (skip <= 1) {
			count = Math.min(count, this.header.pointsCount - this.readOffset);
			const start = this.header.pointsOffset + this.readOffset * this.header.pointsStructSize;
			const end = start + count * this.header.pointsStructSize;
			const res = {
				buffer: this.arraybuffer.slice(start, end),
				count: count,
				hasMoreData: this.readOffset + count < this.header.pointsCount
			};
			this.readOffset += count;
			return res;
		} else {
			const pointsToRead = Math.min(count * skip, this.header.pointsCount - this.readOffset);
			const bufferSize = Math.ceil(pointsToRead / skip);
			let pointsRead = 0;

			const buf = new Uint8Array(bufferSize * this.header.pointsStructSize);
			for (let i = 0; i < pointsToRead; i++) {
				if (i % skip === 0) {
					const start = this.header.pointsOffset + this.readOffset * this.header.pointsStructSize;
					const src = new Uint8Array(this.arraybuffer, start, this.header.pointsStructSize);
					buf.set(src, pointsRead * this.header.pointsStructSize);
					pointsRead++;
				}
				this.readOffset++;
			}

			return {
				buffer: buf.buffer,
				count: pointsRead,
				hasMoreData: this.readOffset < this.header.pointsCount
			};
		}
	}

	async close(): Promise<void> {
		this.arraybuffer = null;
	}
}

interface LazResponse {
	status?: number;
	type?: string;
	details?: unknown;
	header?: LASHeader;
	buffer?: ArrayBuffer;
	count?: number;
	hasMoreData?: boolean;
}

interface PendingRequest {
	resolve: (value: LazResponse) => void;
	reject: (error: Error) => void;
}

const LAZ_WORKER = 'LASLAZWorker';

export class LAZLoader {
	arraybuffer: ArrayBuffer;
	ww: Worker | null = null;
	private pending: PendingRequest[] = [];

	constructor(arraybuffer: ArrayBuffer) {
		this.arraybuffer = arraybuffer;
	}

	private failAll(error: Error): void {
		const pending = this.pending;
		this.pending = [];
		for (const request of pending) request.reject(error);
	}

	private handleMessage(data: LazResponse): void {
		const request = this.pending.shift();
		if (!request) return;
		if (data?.status === 1) {
			request.resolve(data);
		} else {
			const error = new Error(String(data?.details ?? 'LAZ worker request failed'));
			request.reject(error);
			this.failAll(error);
			this.discardWorker();
		}
	}

	private handleError(error: Error): void {
		this.failAll(error);
		this.discardWorker();
	}

	private discardWorker(): void {
		if (this.ww) {
			workerPool.discardWorker(LAZ_WORKER, this.ww);
			this.ww = null;
		}
	}

	private ensureWorker(): Worker {
		if (this.ww) return this.ww;

		const worker = workerPool.getWorker(LAZ_WORKER);
		worker.onmessage = (e: MessageEvent) => this.handleMessage(e.data);
		worker.onerror = (event: ErrorEvent) => {
			this.handleError(event.error ?? new Error(event.message || 'LASLAZWorker failed'));
		};
		this.ww = worker;
		return worker;
	}

	/** One request in flight at a time; the queue keeps worker reuse race-free. */
	private request(req: Record<string, unknown>, transfer: Transferable[] = []): Promise<LazResponse> {
		let worker: Worker;
		try {
			worker = this.ensureWorker();
		} catch (error) {
			return Promise.reject(error);
		}

		const { promise, resolve, reject } = Promise.withResolvers<LazResponse>();
		this.pending.push({ resolve, reject });
		try {
			worker.postMessage(req, transfer);
		} catch (error) {
			this.pending.pop();
			reject(error instanceof Error ? error : new Error(String(error)));
		}
		return promise;
	}

	async open(): Promise<boolean> {
		const r = await this.request({ type: 'open', arraybuffer: this.arraybuffer }, [this.arraybuffer]);
		if (r.status !== 1) throw new Error('Failed to open file');
		return true;
	}

	async getHeader(): Promise<LASHeader> {
		const r = await this.request({ type: 'header' });
		if (r.status !== 1 || !r.header) throw new Error('Failed to get header');
		return r.header;
	}

	async readData(count: number, _offset?: number, skip?: number): Promise<{ buffer: ArrayBuffer; count: number; hasMoreData: boolean }> {
		const r = await this.request({ type: 'read', count, skip });
		if (r.status !== 1 || !(r.buffer instanceof ArrayBuffer)) throw new Error('Failed to read data');
		return {
			buffer: r.buffer,
			count: r.count ?? 0,
			hasMoreData: r.hasMoreData === true
		};
	}

	async close(): Promise<boolean> {
		const r = await this.request({ type: 'close' });
		if (this.ww) {
			this.ww.onmessage = null;
			this.ww.onerror = null;
			workerPool.returnWorker(LAZ_WORKER, this.ww);
			this.ww = null;
		}
		if (r.status !== 1) throw new Error('Failed to close file');
		return true;
	}
}

export class LASFile {
	arraybuffer: ArrayBuffer;
	version: number = 0;
	versionAsString: string = '';
	formatId: number = 0;
	isCompressed: boolean = false;
	loader: LASLoader | LAZLoader;

	constructor(arraybuffer: ArrayBuffer) {
		this.arraybuffer = arraybuffer;
		this.determineVersion();
		if (this.version > 12) {
			throw new Error(
				`LAS ${this.versionAsString} is not supported by LASFile; only LAS <= 1.2 is supported. ` +
				'LAS 1.4 point formats 6-8 are decoded by the EPT/COPC path (EptLaszipDecoderWorker).',
			);
		}

		this.determineFormat();
		if (pointFormatReaders[this.formatId] === undefined) {
			throw new Error(
				`LAS point format ${this.formatId} is not supported; LASFile supports formats 0-3 (LAS <= 1.2).`,
			);
		}

		this.loader = this.isCompressed ? new LAZLoader(this.arraybuffer) : new LASLoader(this.arraybuffer);
	}

	determineFormat(): void {
		const formatId = readAs(this.arraybuffer, Uint8Array, 32 * 3 + 8);
		const bit_7 = (formatId & 0x80) >> 7;
		const bit_6 = (formatId & 0x40) >> 6;
		if (bit_7 === 1 && bit_6 === 1) {
			throw new Error('Old style compression not supported');
		}
		this.formatId = formatId & 0x3f;
		this.isCompressed = bit_7 === 1 || bit_6 === 1;
	}

	determineVersion(): void {
		const ver = new Int8Array(this.arraybuffer, 24, 2);
		this.version = ver[0] * 10 + ver[1];
		this.versionAsString = ver[0] + '.' + ver[1];
	}

	open(): Promise<any> {
		return this.loader.open();
	}

	getHeader(): Promise<LASHeader> {
		return this.loader.getHeader();
	}

	readData(count: number, start?: number, skip?: number): Promise<any> {
		return this.loader.readData(count, start, skip);
	}

	close(): Promise<any> {
		return this.loader.close();
	}
}

export class LASDecoder {
	arrayb: ArrayBuffer;
	decoder: (dv: DataView) => LASPoint;
	pointFormatID: number;
	pointsCount: number;
	pointSize: number;
	scale: [number, number, number];
	offset: [number, number, number];
	mins: [number, number, number];
	maxs: [number, number, number];

	constructor(
		buffer: ArrayBuffer,
		pointFormatID: number,
		pointSize: number,
		pointsCount: number,
		scale: [number, number, number],
		offset: [number, number, number],
		mins: [number, number, number],
		maxs: [number, number, number]
	) {
		this.arrayb = buffer;
		this.decoder = pointFormatReaders[pointFormatID] || pointFormatReaders[0];
		this.pointFormatID = pointFormatID;
		this.pointsCount = pointsCount;
		this.pointSize = pointSize;
		this.scale = scale;
		this.offset = offset;
		this.mins = mins;
		this.maxs = maxs;
	}

	getPoint(index: number): LASPoint {
		if (index < 0 || index >= this.pointsCount) {
			throw new Error('Point index out of range');
		}
		const dv = new DataView(this.arrayb, index * this.pointSize, this.pointSize);
		return this.decoder(dv);
	}
}

const LAS_DECODER_WORKER = 'LASDecoderWorker';

/** Raw point-record slice passed from LasLazLoader.parse() to the decoder worker. */
export interface LasBatchBuffer {
	buffer: ArrayBuffer;
	pointsCount: number;
	pointSize: number;
	pointFormatID: number;
	scale: [number, number, number];
	offset: [number, number, number];
	mins: [number, number, number];
	maxs: [number, number, number];
}

export class LasLazBatcher {
	node: any;
	request: number;

	constructor(node: any) {
		this.node = node;
		this.request = node.loadRequest;
	}

	push(lasBuffer: LasBatchBuffer | LASDecoder): void {
		if (this.node.disposed || !this.node.loading || this.node.loadRequest !== this.request) return;
		const sourceBuffer = 'buffer' in lasBuffer ? lasBuffer.buffer : lasBuffer.arrayb;
		if (!(sourceBuffer instanceof ArrayBuffer)) {
			failNodeLoading(this.node, new Error('LasLazBatcher: point buffer is missing'));
			return;
		}

		let worker: Worker;
		try {
			worker = workerPool.getWorker(LAS_DECODER_WORKER);
		} catch (error) {
			failNodeLoading(this.node, error);
			return;
		}
		const node = this.node;
		const request = this.request;
		const pointAttributes = node.pcoGeometry.pointAttributes;

		worker.onerror = (event: ErrorEvent) => {
			workerPool.discardWorker(LAS_DECODER_WORKER, worker);
			if (node.disposed || !node.loading || node.loadRequest !== request) return;
			failNodeLoading(node, event.error ?? new Error(event.message || 'LASDecoderWorker failed'));
		};

		worker.onmessage = (e: MessageEvent) => {
			if (node.disposed || !node.loading || node.loadRequest !== request) {
				workerPool.returnWorker(LAS_DECODER_WORKER, worker);
				return;
			}
			if (e.data?.error) {
				workerPool.discardWorker(LAS_DECODER_WORKER, worker);
				failNodeLoading(node, new Error(String(e.data.error)));
				return;
			}

			const geometry = new THREE.BufferGeometry();
			const numPoints = lasBuffer.pointsCount;

			const positions = new Float32Array(e.data.position);
			const colors = new Uint8Array(e.data.color);
			const intensities = new Float32Array(e.data.intensity);
			const classifications = new Uint8Array(e.data.classification);
			const returnNumbers = new Uint8Array(e.data.returnNumber);
			const numberOfReturns = new Uint8Array(e.data.numberOfReturns);
			const pointSourceIDs = new Uint16Array(e.data.pointSourceID);
			const indices = new Uint32Array(e.data.indices);

			geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
			geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4, true));
			geometry.setAttribute('intensity', new THREE.BufferAttribute(intensities, 1));
			geometry.setAttribute('classification', new THREE.BufferAttribute(classifications, 1));
			geometry.setAttribute('return number', new THREE.BufferAttribute(returnNumbers, 1));
			geometry.setAttribute('number of returns', new THREE.BufferAttribute(numberOfReturns, 1));
			geometry.setAttribute('source id', new THREE.BufferAttribute(pointSourceIDs, 1));
			geometry.setAttribute('indices', new THREE.BufferAttribute(indices, 4, true));

			for (const key in e.data.ranges) {
				const range = e.data.ranges[key];
				const attribute = pointAttributes.attributes.find((a: any) => a.name === key);
				if (attribute && attribute.range) {
					attribute.range[0] = Math.min(attribute.range[0], range[0]);
					attribute.range[1] = Math.max(attribute.range[1], range[1]);
				}
			}

			const tightBoundingBox = new THREE.Box3(
				new THREE.Vector3().fromArray(e.data.tightBoundingBox.min),
				new THREE.Vector3().fromArray(e.data.tightBoundingBox.max)
			);

			geometry.boundingBox = this.node.boundingBox;
			this.node.tightBoundingBox = tightBoundingBox;
			this.node.mean = new THREE.Vector3(...e.data.mean);

			this.node.geometry = geometry;
			this.node.numPoints = numPoints;
			this.node.loaded = true;
			this.node.loading = false;
			runtime.numNodesLoading = Math.max(0, runtime.numNodesLoading - 1);

			workerPool.returnWorker(LAS_DECODER_WORKER, worker);
		};

		const message = {
			buffer: sourceBuffer,
			numPoints: lasBuffer.pointsCount,
			pointSize: lasBuffer.pointSize,
			pointFormatID: lasBuffer.pointFormatID,
			scale: lasBuffer.scale,
			offset: lasBuffer.offset,
			mins: lasBuffer.mins,
			maxs: lasBuffer.maxs,
		};

		worker.postMessage(message, [message.buffer]);
	}
}

export class LasLazLoader {
	version: Version;
	extension: 'las' | 'laz';

	constructor(version: string | Version, extension: 'las' | 'laz' = 'laz') {
		if (typeof version === 'string') {
			this.version = new Version(version);
		} else {
			this.version = version;
		}
		this.extension = extension;
	}

	static progressCB = (_progress: number) => {};

	load(node: any): void {
		if (node.disposed || node.loaded || !node.loading) return;

		const request = node.loadRequest;
		let url = typeof node.getURL === 'function' ? node.getURL() : `${node.pcoGeometry.octreeDir}/${node.name}`;
		if (this.version.equalOrHigher('1.4')) {
			url += `.${this.extension}`;
		}
		const xhr = XHRFactory.createXMLHttpRequest();
		xhr.open('GET', url, true);
		xhr.responseType = 'arraybuffer';
		xhr.overrideMimeType('text/plain; charset=x-user-defined');

		xhr.onreadystatechange = () => {
			if (xhr.readyState === 4) {
				if (node.disposed || !node.loading || node.loadRequest !== request) return;
				if (xhr.status === 200 || xhr.status === 0) {
					const buffer = xhr.response;
					this.parse(node, buffer).catch((error) => {
						if (node.disposed || node.loadRequest !== request) return;
						failNodeLoading(node, error);
					});
				} else {
					failNodeLoading(node, new Error(`Failed to load ${url}: HTTP ${xhr.status}`));
				}
			}
		};

		try {
			xhr.send(null);
		} catch (error) {
			if (node.disposed || node.loadRequest !== request) return;
			failNodeLoading(node, error);
		}
	}

	async parse(node: any, buffer: ArrayBuffer): Promise<void> {
		if (node.disposed || !node.loading) return;
		const lf = new LASFile(buffer);
		const handler = new LasLazBatcher(node);

		await lf.open();
		const header = await lf.getHeader();

		const skip = 1;
		let totalRead = 0;
		const totalToRead = skip <= 1 ? header.pointsCount : header.pointsCount / skip;
		let hasMoreData = true;

		while (hasMoreData) {
			const data = await lf.readData(1000 * 1000, 0, skip);

			handler.push({
				buffer: data.buffer,
				pointsCount: data.count,
				pointSize: header.pointsStructSize,
				pointFormatID: header.pointsFormatId,
				scale: header.scale,
				offset: header.offset,
				mins: header.mins,
				maxs: header.maxs,
			});

			totalRead += data.count;
			LasLazLoader.progressCB(totalRead / totalToRead);
			hasMoreData = data.hasMoreData;
		}

		header.totalRead = totalRead;
		header.versionAsString = lf.versionAsString;
		header.isCompressed = lf.isCompressed;

		LasLazLoader.progressCB(1);

		try {
			await lf.close();
		} catch (e) {
			console.error('failed to close las/laz file!!!');
			throw e;
		}
	}
}

/** Point attribute set used by LAS/LAZ octree node files. */
export function lasLazAttributes(): PointAttributes {
	const attributes = new PointAttributes();
	attributes.add(PointAttribute.POSITION_CARTESIAN);
	attributes.add(new PointAttribute('rgba', PointAttributeTypes.DATA_TYPE_UINT8, 4));
	attributes.add(new PointAttribute('intensity', PointAttributeTypes.DATA_TYPE_UINT16, 1));
	attributes.add(new PointAttribute('classification', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	attributes.add(new PointAttribute('gps-time', PointAttributeTypes.DATA_TYPE_DOUBLE, 1));
	attributes.add(new PointAttribute('number of returns', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	attributes.add(new PointAttribute('return number', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	attributes.add(new PointAttribute('source id', PointAttributeTypes.DATA_TYPE_UINT16, 1));
	return attributes;
}
