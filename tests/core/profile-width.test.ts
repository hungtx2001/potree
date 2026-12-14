// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Profile } from '../../src/core/tools/Profile.js';
import { ProfileData, ProfileRequest } from '../../src/core/tools/ProfileRequest.js';
import { EventDispatcher } from '../../src/core/EventDispatcher.js';
import { ProfileWindowController } from '../../src/viewer/profile.js';

function profile(width = 2): Profile {
	const item = new Profile();
	item.addMarker(new THREE.Vector3(0, 0, 0));
	item.addMarker(new THREE.Vector3(0, 10, 0));
	item.setWidth(width);
	return item;
}

function stubPointcloud(positions: number[][]) {
	const array = new Float32Array(positions.length * 3);
	positions.forEach((position, index) => array.set(position, index * 3));
	const node = {
		level: 0,
		loaded: true,
		numPoints: positions.length,
		boundingBox: new THREE.Box3(new THREE.Vector3(-100, -100, -100), new THREE.Vector3(100, 100, 100)),
		geometry: { attributes: { position: { array, itemSize: 3 } } },
		children: {},
		getLevel: () => 0,
		hasChildren: false,
		load: () => {},
	};
	return {
		position: new THREE.Vector3(),
		matrixWorld: new THREE.Matrix4(),
		pcoGeometry: { root: node, hierarchyStepSize: 1 },
		profileRequests: [] as ProfileRequest[],
		nodeIntersectsProfile: () => true,
	};
}

function accepted(profileLike: Profile, positions: number[][]) {
	const cloud = stubPointcloud(positions);
	const request = new ProfileRequest(cloud, profileLike, Infinity, { onProgress: () => {}, onFinish: () => {} });
	const data = new ProfileData(profileLike);
	const results = [...request.getAccepted(
		positions.length,
		cloud.pcoGeometry.root,
		new THREE.Matrix4(),
		data.segments[0],
		new THREE.Vector3(0, 1, 0),
		data.segments[0].points,
		0
	)];
	const last = results[results.length - 1] as [Uint32Array, Float64Array, Float32Array];
	return { request, acceptedIndexes: Array.from(last[0]), width: request.width };
}

describe('profile width editing', () => {
	it('updates the profile cross-section geometry and rejects invalid widths', () => {
		const item = profile(2);
		expect(item.boxes[0].scale.z).toBe(2);

		item.setWidth(4.5);
		expect(item.getWidth()).toBe(4.5);
		expect(item.boxes[0].scale.z).toBe(4.5);

		item.setWidth(0);
		item.setWidth(Number.NaN);
		expect(item.getWidth()).toBe(4.5);
	});

	it('snapshots width per request and applies the half-width boundary exactly', () => {
		const item = profile(2);
		const inside = [0.5, 5, 0];
		const boundary = [1, 5, 0];
		const outside = [1.5, 5, 0];

		const narrow = accepted(item, [inside, boundary, outside]);
		expect(narrow.width).toBe(2);
		expect(narrow.acceptedIndexes).toEqual([0]);

		// Widening after the request exists must not retroactively change its filter.
		item.setWidth(4);
		expect(narrow.request.width).toBe(2);
		expect(narrow.acceptedIndexes).toEqual([0]);

		const wide = accepted(item, [inside, boundary, outside]);
		expect(wide.width).toBe(4);
		expect(wide.acceptedIndexes).toEqual([0, 1, 2]);
	});
});

interface ControllerScene {
	pointclouds: unknown[];
	profiles: unknown[];
	addEventListener: () => void;
	removeEventListener: () => void;
}

interface ControllerWindow {
	batches: number[];
	reset: () => void;
	addPoints: (cloud: unknown, points: { numPoints: number }) => void;
}

class ControllerViewer extends EventDispatcher {
	scene: ControllerScene;
	profileWindow: ControllerWindow;

	constructor(cloud: unknown) {
		super();
		this.scene = {
			pointclouds: [cloud],
			profiles: [],
			addEventListener: () => {},
			removeEventListener: () => {},
		};
		this.profileWindow = {
			batches: [],
			reset() {
				this.batches = [];
			},
			addPoints(_cloud, points) {
				this.batches.push(points.numPoints);
			},
		};
	}
}

describe('profile window request invalidation', () => {
	it('ignores progress from a superseded width request', () => {
		const callbacks: Array<{ onProgress: (event: unknown) => void }> = [];
		const cloud = {
			visible: true,
			getPointsInProfile: (_profile: unknown, _maxDepth: unknown, callback: { onProgress: (event: unknown) => void }) => {
				callbacks.push({ onProgress: callback.onProgress });
				return { cancel: () => {} };
			},
		};
		const viewer = new ControllerViewer(cloud);
		const controller = new ProfileWindowController(viewer);
		const item = profile(2);
		controller.setProfile(item);

		const first = callbacks[0];
		item.setWidth(4);
		controller._applyRecompute();
		expect(callbacks).toHaveLength(2);

		first.onProgress({ points: { segments: [{ points: { numPoints: 9 } }] } });
		expect(viewer.profileWindow.batches).toEqual([]);

		callbacks[1].onProgress({ points: { segments: [{ points: { numPoints: 3 } }] } });
		expect(viewer.profileWindow.batches).toEqual([3]);
		expect(controller.numPoints).toBe(3);
	});
});
