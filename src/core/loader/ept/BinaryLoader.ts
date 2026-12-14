import * as THREE from 'three';
import { Key } from 'copc';
import { XHRFactory } from '../../utils/XHRFactory.js';
import { workerPool } from '../../runtime/runtime.js';
import { failNodeLoading } from '../loadError.js';
import { applyDecodedAttributes } from '../applyDecodedAttributes.js';

const WORKER_NAME = 'EptBinaryDecoderWorker';

export class EptBinaryLoader {
	extension(): string {
		return '.bin';
	}

	/** Logical worker name; EptZstandardLoader overrides it. */
	workerName(): string {
		return WORKER_NAME;
	}

	load(node: any): void {
		if (node.disposed || node.loaded || !node.loading) return;

		const request = node.loadRequest;
		const url = `${node.owner.base}/ept-data/${Key.toString(node.key)}${this.extension()}`;
		const xhr = XHRFactory.createXMLHttpRequest();
		xhr.open('GET', url, true);
		xhr.responseType = 'arraybuffer';
		xhr.overrideMimeType('text/plain; charset=x-user-defined');
		xhr.onreadystatechange = () => {
			if (xhr.readyState === 4) {
				if (node.disposed || !node.loading || node.loadRequest !== request) return;
				if (xhr.status === 200) {
					const buffer = xhr.response as ArrayBuffer;
					this.parse(node, buffer);
				} else {
					failNodeLoading(node, new Error(`Failed to load ${url}: HTTP ${xhr.status}`));
				}
			}
		};

		try {
			xhr.send(null);
		} catch (e) {
			failNodeLoading(node, e);
		}
	}

	parse(node: any, buffer: ArrayBuffer): void {
		if (node.disposed || !node.loading) return;
		const request = node.loadRequest;

		const workerName = this.workerName();
		let worker: Worker;
		try {
			worker = workerPool.getWorker(workerName);
		} catch (error) {
			failNodeLoading(node, error);
			return;
		}

		worker.onerror = (event: ErrorEvent) => {
			workerPool.discardWorker(workerName, worker);
			if (node.disposed || !node.loading || node.loadRequest !== request) return;
			failNodeLoading(node, event.error ?? new Error(event.message || `${workerName} failed`));
		};

		worker.onmessage = (e: MessageEvent) => {
			if (node.disposed || !node.loading || node.loadRequest !== request) {
				workerPool.returnWorker(workerName, worker);
				return;
			}
			if (e.data?.error) {
				workerPool.discardWorker(workerName, worker);
				failNodeLoading(node, new Error(String(e.data.error)));
				return;
			}

			const g = new THREE.BufferGeometry();
			const numPoints = e.data.numPoints;

			const position = new Float32Array(e.data.position);
			g.setAttribute('position', new THREE.BufferAttribute(position, 3));

			const indices = new Uint32Array(e.data.indices);
			g.setAttribute('indices', new THREE.BufferAttribute(indices, 4));

			if (e.data.color) {
				const color = new Uint8Array(e.data.color);
				g.setAttribute('color', new THREE.BufferAttribute(color, 4, true));
			}
			if (e.data.intensity) {
				const intensity = new Float32Array(e.data.intensity);
				g.setAttribute('intensity', new THREE.BufferAttribute(intensity, 1));
			}
			if (e.data.classification) {
				const classification = new Uint8Array(e.data.classification);
				g.setAttribute('classification', new THREE.BufferAttribute(classification, 1));
			}
			if (e.data.returnNumber) {
				const returnNumber = new Uint8Array(e.data.returnNumber);
				g.setAttribute('return number', new THREE.BufferAttribute(returnNumber, 1));
			}
			if (e.data.numberOfReturns) {
				const numberOfReturns = new Uint8Array(e.data.numberOfReturns);
				g.setAttribute('number of returns', new THREE.BufferAttribute(numberOfReturns, 1));
			}
			if (e.data.pointSourceId) {
				const pointSourceId = new Uint16Array(e.data.pointSourceId);
				g.setAttribute('source id', new THREE.BufferAttribute(pointSourceId, 1));
			}

			g.attributes.indices.normalized = true;
			applyDecodedAttributes(g, e.data, node.owner.pointAttributes);

			const tightBoundingBox = new THREE.Box3(
				new THREE.Vector3().fromArray(e.data.tightBoundingBox.min),
				new THREE.Vector3().fromArray(e.data.tightBoundingBox.max)
			);

			node.doneLoading(
				g,
				tightBoundingBox,
				numPoints,
				new THREE.Vector3(...e.data.mean)
			);

			workerPool.returnWorker(workerName, worker);
		};

		const schema = node.owner?.ept?.schema;
		if (!Array.isArray(schema)) {
			workerPool.returnWorker(workerName, worker);
			failNodeLoading(node, new Error('EPT binary node has no ept.json schema'));
			return;
		}

		const message = {
			buffer,
			schema,
			mins: (node.bounds as number[]).slice(0, 3),
		};

		worker.postMessage(message, [message.buffer]);
	}
}
