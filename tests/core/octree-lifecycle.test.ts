// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { PointCloudOctree } from '../../src/core/octree/PointCloudOctree.js';
import { PointCloudOctreeGeometry, PointCloudOctreeGeometryNode } from '../../src/core/octree/PointCloudOctreeGeometry.js';
import { PointCloudMaterial } from '../../src/core/materials/PointCloudMaterial.js';
import { Scene } from '../../src/core/Scene.js';
import { OctreeGeometry, OctreeGeometryNode } from '../../src/core/loader/OctreeGeometry.js';
import { lru, runtime } from '../../src/core/runtime/runtime.js';
import { markVisibilityDirty, updateVisibility } from '../../src/core/rendering/Potree_update_visibility.js';

function makeTree(): {
	octree: PointCloudOctree;
	root: PointCloudOctreeGeometryNode;
	pcoGeometry: PointCloudOctreeGeometry;
} {
	const boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
	const pcoGeometry = new PointCloudOctreeGeometry();
	pcoGeometry.spacing = 1;
	pcoGeometry.boundingBox = boundingBox;
	pcoGeometry.tightBoundingBox = boundingBox.clone();
	pcoGeometry.boundingSphere = boundingBox.getBoundingSphere(new THREE.Sphere());
	pcoGeometry.pointAttributes = { attributes: [] };
	pcoGeometry.hierarchyStepSize = 1;
	pcoGeometry.offset = new THREE.Vector3(0, 0, 0);
	pcoGeometry.nodes = {};

	const root = new PointCloudOctreeGeometryNode('r', pcoGeometry, boundingBox);
	root.level = 0;
	root.hasChildren = true;
	root.numPoints = 8;
	root.geometry = new THREE.BufferGeometry();
	root.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24), 3));
	pcoGeometry.root = root;
	pcoGeometry.nodes.r = root;

	const material = new PointCloudMaterial();
	const octree = new PointCloudOctree(pcoGeometry, material);
	return { octree, root, pcoGeometry };
}

describe('PointCloudOctree resource lifecycle', () => {
	it('disposes GPU geometry, scene nodes and material exactly once', () => {
		const { octree, root } = makeTree();
		const geometryDispose = vi.spyOn(root.geometry as THREE.BufferGeometry, 'dispose');
		const materialDispose = vi.spyOn(octree.material, 'dispose');
		const events: string[] = [];
		octree.addEventListener('dispose', () => events.push('dispose'));

		const treeNode = octree.toTreeNode(root, null);
		expect(treeNode).not.toBeNull();
		expect(octree.children).toHaveLength(1);
		expect(octree.children[0]).toBe(treeNode!.sceneNode);

		octree.dispose();

		expect(geometryDispose).toHaveBeenCalledTimes(1);
		expect(materialDispose).toHaveBeenCalledTimes(1);
		expect(root.geometry).toBeNull();
		expect(root.disposed).toBe(true);
		expect(octree.children).toHaveLength(0);
		expect(octree.visibleNodes).toHaveLength(0);
		expect(octree.visibleGeometry).toHaveLength(0);
		expect(octree.profileRequests).toHaveLength(0);
		expect(octree.root).toBeNull();
		expect(octree.disposed).toBe(true);
		expect(events).toEqual(['dispose']);
	});

	it('is idempotent and never re-adds nodes after disposal', () => {
		const { octree, root } = makeTree();
		const geometryDispose = vi.spyOn(root.geometry as THREE.BufferGeometry, 'dispose');

		octree.dispose();
		octree.dispose();

		expect(geometryDispose).toHaveBeenCalledTimes(1);

		// A late buffer response sets node.geometry/loaded directly; it must never reach the GPU.
		root.geometry = new THREE.BufferGeometry();
		root.loaded = true;
		expect(octree.toTreeNode(root, null)).toBeNull();
		expect(octree.children).toHaveLength(0);
	});

	it('aborts loading without making the node terminal', () => {
		const { octree, root } = makeTree();
		root.loading = true;

		octree.abortLoading();
		expect(root.disposed).toBe(false);
		expect(root.loading).toBe(false);

		octree.dispose();
		expect(root.disposed).toBe(true);
	});

	it('survives a visibility -> LRU eviction -> reload cycle', () => {
		const { octree, root, pcoGeometry } = makeTree();
		const previousBudget = runtime.pointBudget;
		const previousLimit = lru.pointLoadLimit;
		const previousLoading = runtime.numNodesLoading;
		const previousUploadBudget = runtime.uploadBudgetMs;
		const baseline = lru.size();
		let loadCalls = 0;

		runtime.pointBudget = 1_000_000;
		runtime.numNodesLoading = 0;
		// The upload budget is wall-clock based; make the deterministic single-node
		// expectation independent of machine load.
		runtime.uploadBudgetMs = 1_000_000;
		root.loaded = true;
		root.numPoints = 8;
		pcoGeometry.loader = {
			version: { equalOrHigher: () => false, upTo: () => true },
			load: () => {
				loadCalls++;
			},
		};
		octree.visible = true;

		const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
		camera.updateMatrixWorld();
		const renderer = { domElement: { clientHeight: 100, clientWidth: 100 } };

		markVisibilityDirty();
		const first = updateVisibility([octree], camera, renderer);
		runtime.uploadBudgetMs = previousUploadBudget;
		expect(first.visibleNodes).toHaveLength(1);
		expect(lru.contains(root)).toBe(true);
		expect(octree.children).toHaveLength(1);

		// A second cached node is required because freeMemory() bails out at one element.
		const dummy = { id: Number.MAX_SAFE_INTEGER, loaded: true, numPoints: 1, dispose: () => {} };
		lru.touch(dummy);

		try {
			lru.pointLoadLimit = 0;
			lru.freeMemory();
		} finally {
			lru.pointLoadLimit = previousLimit;
		}

		// Eviction is reloadable: GPU geometry and scene node are gone, node is still alive.
		expect(root.loaded).toBe(false);
		expect(root.geometry).toBeNull();
		expect(root.disposed).toBe(false);
		expect(lru.contains(root)).toBe(false);
		expect(octree.children).toHaveLength(0);

		// The next visibility pass requests the node again instead of skipping it forever.
		markVisibilityDirty();
		const second = updateVisibility([octree], camera, renderer);
		expect(second.visibleNodes).toHaveLength(0);
		expect(loadCalls).toBe(1);
		expect(root.loading).toBe(true);

		// Simulate the loader completing, then re-run visibility to re-upload.
		root.geometry = new THREE.BufferGeometry();
		root.loaded = true;
		root.loading = false;
		markVisibilityDirty();
		const third = updateVisibility([octree], camera, renderer);
		expect(third.visibleNodes).toHaveLength(1);
		expect(octree.children).toHaveLength(1);
		expect(root.disposed).toBe(false);

		octree.dispose();

		// Teardown removes the node from the LRU and drops the visibility cache entry.
		expect(lru.contains(root)).toBe(false);
		expect(lru.contains(dummy)).toBe(false);
		expect(lru.size()).toBe(baseline);

		runtime.pointBudget = previousBudget;
		runtime.numNodesLoading = previousLoading;
		markVisibilityDirty();
	});

	it('does not grow retained nodes across load/remove/dispose cycles', () => {
		const trees: PointCloudOctree[] = [];

		for (let i = 0; i < 5; i++) {
			const { octree, root } = makeTree();
			octree.toTreeNode(root, null);
			expect(octree.children).toHaveLength(1);
			octree.dispose();
			trees.push(octree);
		}

		for (const tree of trees) {
			expect(tree.children).toHaveLength(0);
			expect(tree.visibleNodes).toHaveLength(0);
			expect(tree.root).toBeNull();
			expect(tree.disposed).toBe(true);
		}
	});

	it('runs geometry-node dispose handlers and clears them', () => {
		const { root } = makeTree();
		const handler = vi.fn();
		root.oneTimeDisposeHandlers.push(handler);

		root.dispose();

		expect(handler).toHaveBeenCalledTimes(1);
		expect(root.oneTimeDisposeHandlers).toHaveLength(0);

		root.dispose();
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('releases root geometry owned by the Potree 2.0 loader node type', () => {
		const boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
		const octreeGeometry = new OctreeGeometry();
		octreeGeometry.boundingBox = boundingBox;

		const root = new OctreeGeometryNode('r', octreeGeometry, boundingBox);
		root.geometry = new THREE.BufferGeometry();
		root.oneTimeDisposeHandlers.push(() => {});
		octreeGeometry.root = root;

		const geometryDispose = vi.spyOn(root.geometry, 'dispose');
		const octree = new PointCloudOctree(octreeGeometry);
		expect(octree.root).toBe(root);

		octree.dispose();

		// The loader node's own dispose() skips the root; the tree must still free it.
		expect(geometryDispose).toHaveBeenCalledTimes(1);
		expect(root.geometry).toBeNull();
		expect(root.oneTimeDisposeHandlers).toHaveLength(0);
	});

	it('Scene.removePointCloud releases the cloud by default', () => {
		const scene = new Scene();
		const { octree } = makeTree();
		scene.addPointCloud(octree);
		expect(scene.pointclouds).toHaveLength(1);

		scene.removePointCloud(octree);
		expect(scene.pointclouds).toHaveLength(0);
		expect(octree.disposed).toBe(true);
	});

	it('Scene.removePointCloud can keep a cloud alive for re-adding', () => {
		const scene = new Scene();
		const { octree } = makeTree();
		scene.addPointCloud(octree);

		scene.removePointCloud(octree, false);
		expect(octree.disposed).toBe(false);
		scene.addPointCloud(octree);
		expect(scene.pointclouds).toHaveLength(1);
	});
});
