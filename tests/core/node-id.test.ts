import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OctreeGeometry, OctreeGeometryNode } from '../../src/core/loader/OctreeGeometry.js';
import { PointCloudOctreeGeometry, PointCloudOctreeGeometryNode } from '../../src/core/octree/PointCloudOctreeGeometry.js';

const boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));

describe('octree node ids', () => {
	it('are unique across node implementations that share the global LRU', () => {
		const pocNode = new PointCloudOctreeGeometryNode('r', new PointCloudOctreeGeometry(), boundingBox);
		const octreeLoaderNode = new OctreeGeometryNode('r', new OctreeGeometry(), boundingBox);
		const secondPocNode = new PointCloudOctreeGeometryNode('r0', new PointCloudOctreeGeometry(), boundingBox);

		const ids = [pocNode.id, octreeLoaderNode.id, secondPocNode.id];
		expect(new Set(ids).size).toBe(ids.length);
	});
});
