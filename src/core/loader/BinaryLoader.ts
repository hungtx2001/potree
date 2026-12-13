import * as THREE from 'three';
import { Version } from '../utils/Version.js';
import { workerPool, runtime } from '../runtime/runtime.js';
import { markVisibilityDirty } from '../rendering/Potree_update_visibility.js';
import { failNodeLoading } from './loadError.js';

export class BinaryLoader {
	public version: Version;
	public boundingBox: THREE.Box3;
	public scale: any;

	constructor(version: string | Version, boundingBox: THREE.Box3, scale: any) {
		if (typeof version === 'string') {
			this.version = new Version(version);
		} else {
			this.version = version;
		}

		this.boundingBox = boundingBox;
		this.scale = scale;
	}

	load(node: any): void {
		if (node.disposed || node.loaded || !node.loading) {
			return;
		}

		const request = node.loadRequest;
		let url = node.getURL();

		if (this.version.equalOrHigher('1.4')) {
			url += '.bin';
		}

		fetch(url)
			.then(response => {
				if (!response.ok) {
					throw new Error(`Failed to load file! HTTP status: ${response.status}, file: ${url}`);
				}
				return response.arrayBuffer();
			})
			.then(buffer => {
				if (!node.disposed && node.loading && node.loadRequest === request) {
					this.parse(node, buffer);
				}
			})
			.catch(e => {
				if (node.disposed || node.loadRequest !== request) return;
				failNodeLoading(node, e);
				markVisibilityDirty();
			});
	}

	parse(node: any, buffer: ArrayBuffer): void {
		if (node.disposed || !node.loading) return;
		const request = node.loadRequest;
		const pointAttributes = node.pcoGeometry.pointAttributes;
		const numPoints = buffer.byteLength / node.pcoGeometry.pointAttributes.byteSize;

		if (this.version.upTo('1.5')) {
			node.numPoints = numPoints;
		}

		const workerName = 'BinaryDecoderWorker';
		let worker: Worker;
		try {
			worker = workerPool.getWorker(workerName);
		} catch (error) {
			failNodeLoading(node, error);
			markVisibilityDirty();
			return;
		}

		worker.onerror = function (event: ErrorEvent) {
			workerPool.discardWorker(workerName, worker);
			if (node.disposed || !node.loading || node.loadRequest !== request) return;
			failNodeLoading(node, event.error ?? new Error(event.message || 'BinaryDecoderWorker failed'));
			markVisibilityDirty();
		};

		worker.onmessage = function (e: any) {
			const data = e.data;
			// The tree may be removed, evicted or reloaded while the fetch/worker runs.
			if (node.disposed || !node.loading || node.loadRequest !== request) {
				workerPool.returnWorker(workerName, worker);
				return;
			}
			if (data?.error) {
				workerPool.discardWorker(workerName, worker);
				failNodeLoading(node, new Error(String(data.error)));
				markVisibilityDirty();
				return;
			}
			const buffers = data.attributeBuffers;
			const tightBoundingBox = new THREE.Box3(
				new THREE.Vector3().fromArray(data.tightBoundingBox.min),
				new THREE.Vector3().fromArray(data.tightBoundingBox.max)
			);

			workerPool.returnWorker(workerName, worker);

			const geometry = new THREE.BufferGeometry();

			for (const property in buffers) {
				const buf = buffers[property].buffer;
				const batchAttribute = buffers[property].attribute;

				if (property === 'POSITION_CARTESIAN') {
					geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf), 3));
				} else if (property === 'rgba' || property === 'COLOR_PACKED') {
					const colorAttr = new THREE.BufferAttribute(new Uint8Array(buf), 4, true);
					geometry.setAttribute('rgba', colorAttr);
					geometry.setAttribute('color', colorAttr);
				} else if (property === 'NORMAL_SPHEREMAPPED' || property === 'NORMAL_OCT16' || property === 'NORMAL') {
					geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(buf), 3));
				} else if (property === 'INDICES') {
					const bufferAttribute = new THREE.BufferAttribute(new Uint8Array(buf), 4);
					bufferAttribute.normalized = true;
					geometry.setAttribute('indices', bufferAttribute);
				} else if (property === 'SPACING') {
					const bufferAttribute = new THREE.BufferAttribute(new Float32Array(buf), 1);
					geometry.setAttribute('spacing', bufferAttribute);
				} else {
					const bufferAttribute = new THREE.BufferAttribute(new Float32Array(buf), 1);
					(bufferAttribute as any).potree = {
						offset: buffers[property].offset,
						scale: buffers[property].scale,
						preciseBuffer: buffers[property].preciseBuffer,
						range: batchAttribute.range,
					};

					geometry.setAttribute(property, bufferAttribute);

					const attribute = pointAttributes.attributes.find((a: any) => a.name === batchAttribute.name);
					if (attribute) {
						attribute.range[0] = Math.min(attribute.range[0], batchAttribute.range[0]);
						attribute.range[1] = Math.max(attribute.range[1], batchAttribute.range[1]);

						if (node.getLevel() === 0) {
							attribute.initialRange = batchAttribute.range;
						}
					}
				}
			}

			tightBoundingBox.max.sub(tightBoundingBox.min);
			tightBoundingBox.min.set(0, 0, 0);

			const count = e.data.buffer.byteLength / pointAttributes.byteSize;

			node.numPoints = count;
			node.geometry = geometry;
			node.mean = new THREE.Vector3(...data.mean);
			node.tightBoundingBox = tightBoundingBox;
			node.loaded = true;
			node.loading = false;
			node.estimatedSpacing = data.estimatedSpacing;
			runtime.numNodesLoading = Math.max(0, runtime.numNodesLoading - 1);
			markVisibilityDirty();
		};

		const message = {
			buffer: buffer,
			pointAttributes: pointAttributes,
			version: this.version.version,
			min: [node.boundingBox.min.x, node.boundingBox.min.y, node.boundingBox.min.z],
			offset: [node.pcoGeometry.offset.x, node.pcoGeometry.offset.y, node.pcoGeometry.offset.z],
			scale: this.scale,
			spacing: node.spacing,
			hasChildren: node.hasChildren,
			name: node.name
		};
		worker.postMessage(message, [message.buffer]);
	}
}
