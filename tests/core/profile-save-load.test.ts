// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Scene } from '../../src/core/Scene.js';
import { Profile } from '../../src/core/tools/Profile.js';
import { saveProject } from '../../src/viewer/SaveProject.js';
import { loadProject } from '../../src/viewer/LoadProject.js';

function viewerWith(scene: Scene) {
	return {
		scene,
		classifications: {},
		getPointBudget: () => 1_000_000,
		getFOV: () => 60,
		getEDLEnabled: () => false,
		getEDLRadius: () => 1,
		getEDLStrength: () => 1,
		getBackground: () => 'gradient',
		getMinNodeSize: () => 100,
		getShowBoundingBox: () => false,
		getClipTask: () => 0,
		getClipMethod: () => 0,
	};
}

function profileWithWidth(width: number): Profile {
	const profile = new Profile();
	profile.name = 'Saved profile';
	profile.addMarker(new THREE.Vector3(1, 2, 3));
	profile.addMarker(new THREE.Vector3(4, 5, 6));
	profile.setWidth(width);
	return profile;
}

describe('profile width project round-trip', () => {
	it('keeps the edited width through saveProject and loadProject', async () => {
		const source = new Scene();
		source.addProfile(profileWithWidth(7.25));

		const data = saveProject(viewerWith(source));
		expect(data.profiles).toHaveLength(1);
		expect(data.profiles[0].width).toBe(7.25);

		const target = new Scene();
		await loadProject(viewerWith(target), data);

		expect(target.profiles).toHaveLength(1);
		expect(target.profiles[0].getWidth()).toBe(7.25);
		expect(target.profiles[0].points.map((point) => point.toArray())).toEqual([
			[1, 2, 3],
			[4, 5, 6],
		]);
		// The restored width reaches the cross-section geometry, not just the field.
		expect(target.profiles[0].boxes[0].scale.z).toBe(7.25);
	});

	it('falls back to a finite default width when an old project omits it', async () => {
		const source = new Scene();
		source.addProfile(profileWithWidth(3));
		const data = saveProject(viewerWith(source));
		data.profiles[0].width = undefined;

		const target = new Scene();
		await loadProject(viewerWith(target), data);

		const restored = target.profiles[0];
		expect(restored.getWidth()).toBe(1);
		expect(Number.isFinite(restored.boxes[0].scale.z)).toBe(true);
	});
});
