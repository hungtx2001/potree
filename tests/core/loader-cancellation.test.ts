import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BinaryLoader } from '../../src/core/loader/BinaryLoader.js';
import { failNodeLoading } from '../../src/core/loader/loadError.js';
import { PointCloudOctreeGeometry, PointCloudOctreeGeometryNode } from '../../src/core/octree/PointCloudOctreeGeometry.js';
import { PointCloudCopcGeometryNode } from '../../src/core/octree/PointCloudEptGeometry.js';
import { Version } from '../../src/core/utils/Version.js';
import { runtime, workerPool } from '../../src/core/runtime/runtime.js';

function makeNode(): PointCloudOctreeGeometryNode {
	const boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
	const pcoGeometry = new PointCloudOctreeGeometry();
	pcoGeometry.pointAttributes = { byteSize: 1, attributes: [] };
	return new PointCloudOctreeGeometryNode('r', pcoGeometry, boundingBox);
}

describe('node loading cancellation', () => {
	it('releases the global loading slot exactly once when aborted and destroyed', () => {
		const previous = runtime.numNodesLoading;
		const node = makeNode();
		node.loading = true;
		runtime.numNodesLoading = previous + 1;

		try {
			node.abortLoading();
			expect(node.loading).toBe(false);
			expect(runtime.numNodesLoading).toBe(previous);

			node.destroy();
			expect(node.disposed).toBe(true);
			expect(runtime.numNodesLoading).toBe(previous);
		} finally {
			runtime.numNodesLoading = previous;
		}
	});

	it('does not release another node slot from a stale failure callback', () => {
		const previous = runtime.numNodesLoading;
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		runtime.numNodesLoading = previous + 1;

		try {
			const node = { name: 'stale', loading: false };
			failNodeLoading(node, new Error('aborted'));
			expect(runtime.numNodesLoading).toBe(previous + 1);

			const loadingNode = { name: 'active', loading: true };
			failNodeLoading(loadingNode, new Error('decode'));
			expect(runtime.numNodesLoading).toBe(previous);
		} finally {
			runtime.numNodesLoading = previous;
			errorSpy.mockRestore();
		}
	});

	it('does not let a previous attempt complete a reloaded node', () => {
		const previous = runtime.numNodesLoading;
		const node = makeNode();
		const worker = {
			onmessage: null as ((event: MessageEvent) => void) | null,
			onerror: null as ((event: ErrorEvent) => void) | null,
			postMessage: vi.fn(),
		};
		const factory = () => worker as unknown as Worker;
		const bucket = workerPool.workers.BinaryDecoderWorker;

		workerPool.workers.BinaryDecoderWorker = [];
		workerPool.registerWorkerFactory('BinaryDecoderWorker', factory);

		try {
			node.loading = true;
			node.loadRequest = 1;
			runtime.numNodesLoading = previous + 1;

			const loader = new BinaryLoader(new Version('1.7'), node.boundingBox, 1);
			loader.parse(node, new ArrayBuffer(0));
			const oldMessage = worker.onmessage!;
			const oldError = worker.onerror!;

			node.abortLoading();
			expect(runtime.numNodesLoading).toBe(previous);

			// A new attempt starts before the old response arrives.
			node.loadRequest = 2;
			node.loading = true;
			runtime.numNodesLoading = previous + 1;

			oldMessage({
				data: {
					attributeBuffers: {},
					tightBoundingBox: { min: [0, 0, 0], max: [0, 0, 0] },
					buffer: { byteLength: 0 },
					mean: [0, 0, 0],
				},
			} as unknown as MessageEvent);
			oldError({ error: new Error('late failure') } as ErrorEvent);

			expect(node.geometry).toBeNull();
			expect(node.loaded).toBe(false);
			expect(node.loading).toBe(true);
			expect(runtime.numNodesLoading).toBe(previous + 1);
		} finally {
			if (bucket) workerPool.workers.BinaryDecoderWorker = bucket;
			else delete workerPool.workers.BinaryDecoderWorker;
			delete workerPool.workerFactories.BinaryDecoderWorker;
			runtime.numNodesLoading = previous;
		}
	});

	it('releases the slot of a rejected COPC hierarchy page and allows a retry', async () => {
		const previous = runtime.numNodesLoading;
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const loads: number[] = [];
		const owner: any = {
			cube: [0, 0, 0, 1, 1, 1],
			spacing: 1,
			loader: { load: () => loads.push(loads.length + 1) },
			loadHierarchyPage: async () => {
				throw new Error('hierarchy page 404');
			},
		};
		try {
			const node = new PointCloudCopcGeometryNode(owner);

			await node.load();

			expect(node.loading).toBe(false);
			expect(node.loaded).toBe(false);
			expect((node as any).error).toBeInstanceOf(Error);
			expect(runtime.numNodesLoading).toBe(previous);
			expect(loads).toHaveLength(0);

			owner.loadHierarchyPage = async () => ({ nodes: {}, pages: {} });
			await node.load();

			expect(loads).toHaveLength(1);
			expect(node.loading).toBe(true);
			expect(runtime.numNodesLoading).toBe(previous + 1);
		} finally {
			runtime.numNodesLoading = previous;
			errorSpy.mockRestore();
		}
	});

	it('discards a worker response for a node that was already removed', () => {
		const previous = runtime.numNodesLoading;
		const node = makeNode();
		const worker = {
			onmessage: null as ((event: MessageEvent) => void) | null,
			onerror: null as ((event: ErrorEvent) => void) | null,
			postMessage: vi.fn(),
		};
		const factory = () => worker as unknown as Worker;
		const bucket = workerPool.workers.BinaryDecoderWorker;

		workerPool.workers.BinaryDecoderWorker = [];
		workerPool.registerWorkerFactory('BinaryDecoderWorker', factory);

		try {
			node.loading = true;
			runtime.numNodesLoading = previous + 1;

			const loader = new BinaryLoader(new Version('1.7'), node.boundingBox, 1);
			loader.parse(node, new ArrayBuffer(0));
			expect(worker.onmessage).not.toBeNull();

			// Remove the cloud: the in-flight decode must not resurrect or decrement twice.
			node.destroy();
			expect(runtime.numNodesLoading).toBe(previous);

			worker.onmessage!({
				data: {
					attributeBuffers: {},
					tightBoundingBox: { min: [0, 0, 0], max: [0, 0, 0] },
					buffer: { byteLength: 0 },
					mean: [0, 0, 0],
				},
			} as unknown as MessageEvent);

			expect(node.geometry).toBeNull();
			expect(node.loaded).toBe(false);
			expect(runtime.numNodesLoading).toBe(previous);
		} finally {
			if (bucket) workerPool.workers.BinaryDecoderWorker = bucket;
			else delete workerPool.workers.BinaryDecoderWorker;
			delete workerPool.workerFactories.BinaryDecoderWorker;
			runtime.numNodesLoading = previous;
		}
	});
});
