// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Viewer } from '../../src/viewer/viewer.js';
import { PointCloudArena4D } from '../../src/core/arena4d/PointCloudArena4D.js';

describe('Viewer handoff for Arena4D point clouds', () => {
	it('does not call getAttribute on a cloud that has no attribute table', () => {
		// Minimal geometry shape needed by the PointCloudArena4D constructor.
		const geometry = {
			root: null,
			offset: new THREE.Vector3(0, 0, 0),
			boundingBox: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
			boundingSphere: new THREE.Sphere(new THREE.Vector3(), Math.sqrt(3)),
			addEventListener: () => {},
		};
		const pointcloud = new PointCloudArena4D(
			geometry as unknown as ConstructorParameters<typeof PointCloudArena4D>[0]
		);

		expect((pointcloud as { getAttribute?: unknown }).getAttribute).toBeUndefined();
		expect(() => Viewer.prototype.updateMaterialDefaults.call({}, pointcloud)).not.toThrow();
		// No attribute table means no computed range; the default range stays untouched.
		expect(pointcloud.material.intensityRange[0]).toBe(Infinity);
	});
});
