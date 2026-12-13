// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { markVisibilityDirty, updateVisibility, updateVisibilityStructures } from '../../src/core/rendering/Potree_update_visibility.js';
import { runtime } from '../../src/core/runtime/runtime.js';
import { PointCloudOctreeNode } from '../../src/core/octree/PointCloudOctree.js';
import { PointCloudOctree } from '../../src/core/octree/PointCloudOctree.js';
import { PointCloudOctreeGeometry } from '../../src/core/octree/PointCloudOctreeGeometry.js';
import { PointCloudMaterial } from '../../src/core/materials/PointCloudMaterial.js';

function octreeGeometry(): PointCloudOctreeGeometry {
	const geometry = new PointCloudOctreeGeometry();
	geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
	geometry.pointAttributes = { attributes: [] };
	geometry.offset = new THREE.Vector3(0, 0, 0);
	return geometry;
}

function pointcloudStub(name: string, initialized: boolean): Record<string, unknown> {
	return {
		name,
		visible: true,
		initialized: () => initialized,
		matrixWorld: new THREE.Matrix4(),
		root: {
			isTreeNode: () => false,
		},
		hideDescendants: () => {},
		boundingBoxNodes: [],
		visibleNodes: [],
		visibleGeometry: [],
		numVisibleNodes: 0,
		numVisiblePoints: 0,
		deepestVisibleLevel: 0,
		material: { clipBoxes: [] },
		pointBudget: Infinity,
	};
}

describe('updateVisibilityStructures index alignment', () => {
	it('keeps frustum and camera arrays aligned with uninitialized point clouds', () => {
		const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
		camera.updateMatrixWorld();

		const pointclouds = [pointcloudStub('pending', false), pointcloudStub('ready', true)];
		const result = updateVisibilityStructures(pointclouds, camera);

		expect(result.frustums).toHaveLength(2);
		expect(result.camObjPositions).toHaveLength(2);
		expect(result.frustums[0]).toBeNull();
		expect(result.frustums[1]).toBeInstanceOf(THREE.Frustum);
		expect(result.camObjPositions[1]).toBeInstanceOf(THREE.Vector3);
		expect(result.priorityQueue.size()).toBe(1);
		expect(result.priorityQueue.pop().pointcloud).toBe(1);
	});
});

function treeNode(name: string, numPoints: number, children: unknown[] = []): Record<string, unknown> {
	const boundingBox = new THREE.Box3(new THREE.Vector3(-10, -10, -10), new THREE.Vector3(10, 10, 10));
	return {
		name,
		sceneNode: {
			visible: false,
			material: null,
			position: new THREE.Vector3(),
			matrix: new THREE.Matrix4(),
			matrixWorld: new THREE.Matrix4(),
			updateMatrix: () => {},
			children: [],
		},
		geometryNode: { id: Math.random(), loaded: true, numPoints },
		boundingBox,
		numPoints,
		_visible: false,
		getBoundingBox: () => boundingBox,
		getBoundingSphere: () => new THREE.Sphere(new THREE.Vector3(), 10),
		getLevel: () => name.length - 1,
		getNumPoints: () => numPoints,
		getChildren: () => children,
		isGeometryNode: () => false,
		isTreeNode: () => true,
	};
}

describe('updateVisibility point budget', () => {
	it('stops traversal once the next node would exceed the global point budget', () => {
		const previousBudget = runtime.pointBudget;
		runtime.pointBudget = 6;
		markVisibilityDirty();

		try {
			const octree = new PointCloudOctree(octreeGeometry(), new PointCloudMaterial());
			const children = Array.from({ length: 8 }, (_, i) => treeNode(`r${i}`, 4));
			octree.root = treeNode('r', 4, children);
			octree.visible = true;

			const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
			camera.updateMatrixWorld();
			const renderer = { domElement: { clientHeight: 100, clientWidth: 100 } };

			const result = updateVisibility([octree], camera, renderer);

			expect(result.visibleNodes).toHaveLength(1);
			expect(result.numVisiblePoints).toBe(4);
			expect(result.visibleNodes[0].name).toBe('r');
			expect(octree.numVisibleNodes).toBe(1);
			expect(octree.numVisiblePoints).toBe(4);
		} finally {
			runtime.pointBudget = previousBudget;
			markVisibilityDirty();
		}
	});
});

describe('PointCloudOctree.computeVisibilityTextureData', () => {
	it('encodes child offsets and log2 density into the visibility texture', () => {
		const octree = new PointCloudOctree(octreeGeometry(), new PointCloudMaterial());

		const parent = new PointCloudOctreeNode();
		parent.geometryNode = { name: 'r', density: 4 };
		const child = new PointCloudOctreeNode();
		child.geometryNode = { name: 'r0', density: 16 };

		const result = octree.computeVisibilityTextureData([child, parent]);

		// Sorted by name: 'r' (offset 0), 'r0' (offset 1); node 0 has child index 0.
		expect(result.offsets.get(parent)).toBe(0);
		expect(result.offsets.get(child)).toBe(1);
		expect(result.data[0]).toBe(1); // child mask bit 0
		expect(result.data[1]).toBe(0); // offset to child >> 8
		expect(result.data[2]).toBe(1); // offset to child % 256
		// density 4 -> log2(4)/2 - 1.5 = -0.5 -> (-0.5 + 10) * 10 = 95
		expect(result.data[3]).toBe(95);
		// density 16 -> log2(16)/2 - 1.5 = 0.5 -> 105
		expect(result.data[7]).toBe(105);
	});

	it('writes 100 for nodes without a finite density', () => {
		const octree = new PointCloudOctree(octreeGeometry(), new PointCloudMaterial());
		const node = new PointCloudOctreeNode();
		node.geometryNode = { name: 'r', density: Number.NaN };

		expect(octree.computeVisibilityTextureData([node]).data[3]).toBe(100);
	});
});

describe('updateVisibility cache invalidation', () => {
	it('recomputes after a point cloud is hidden instead of replaying visible nodes', () => {
		const previousBudget = runtime.pointBudget;
		runtime.pointBudget = 1_000_000;
		markVisibilityDirty();

		try {
			const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
			camera.updateMatrixWorld();
			const renderer = { domElement: { clientHeight: 100, clientWidth: 100 } };

			const octree = new PointCloudOctree(octreeGeometry(), new PointCloudMaterial());
			octree.root = treeNode('r', 4);
			octree.visible = true;

			const first = updateVisibility([octree], camera, renderer);
			expect(first.visibleNodes).toHaveLength(1);

			octree.visible = false;
			const hidden = updateVisibility([octree], camera, renderer);
			expect(hidden.visibleNodes).toHaveLength(0);
		} finally {
			runtime.pointBudget = previousBudget;
			markVisibilityDirty();
		}
	});
});

describe('updateVisibility cross-viewer cache isolation', () => {
	it('does not replay one scene visibility result for another scene', () => {
		const previousBudget = runtime.pointBudget;
		runtime.pointBudget = 1_000_000;
		markVisibilityDirty();

		try {
			const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
			camera.updateMatrixWorld();
			const renderer = { domElement: { clientHeight: 100, clientWidth: 100 } };

			const first = new PointCloudOctree(octreeGeometry(), new PointCloudMaterial());
			first.root = treeNode('first', 4);
			first.visible = true;

			const second = new PointCloudOctree(octreeGeometry(), new PointCloudMaterial());
			second.root = treeNode('second', 4);
			second.visible = true;

			const firstResult = updateVisibility([first], camera, renderer);
			expect(firstResult.visibleNodes[0].name).toBe('first');

			// Same camera, same cloud count, same budget: only the cloud identity differs.
			const secondResult = updateVisibility([second], camera, renderer);
			expect(secondResult.visibleNodes).toHaveLength(1);
			expect(secondResult.visibleNodes[0].name).toBe('second');
		} finally {
			runtime.pointBudget = previousBudget;
			markVisibilityDirty();
		}
	});
});
