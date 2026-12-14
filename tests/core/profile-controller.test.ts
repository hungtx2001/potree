// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Scene } from '../../src/core/Scene.js';
import { EventDispatcher } from '../../src/core/EventDispatcher.js';
import { Profile } from '../../src/core/tools/Profile.js';
import { ProfileWindowController } from '../../src/viewer/profile.js';

interface MarkerListeners {
	_listeners: Record<string, unknown[]>;
}

function listenerCount(profile: Profile): { markerMoved: number; widthChanged: number } {
	const state = profile as unknown as MarkerListeners;
	return {
		markerMoved: state._listeners.marker_moved?.length ?? 0,
		widthChanged: state._listeners.width_changed?.length ?? 0,
	};
}

class ControllerViewer extends EventDispatcher {
	scene: Scene;
	profileWindow: { reset: () => void; addPoints: () => void; autoFitEnabled: boolean };

	constructor() {
		super();
		this.scene = new Scene();
		this.profileWindow = {
			autoFitEnabled: true,
			reset: () => {},
			addPoints: () => {},
		};
	}
}

function profile(): Profile {
	const item = new Profile();
	item.addMarker(new THREE.Vector3(0, 0, 0));
	item.addMarker(new THREE.Vector3(0, 5, 0));
	return item;
}

describe('ProfileWindowController profile references', () => {
	it('detaches every profile listener on setProfile(null) and destroy', () => {
		const viewer = new ControllerViewer();
		const controller = new ProfileWindowController(viewer);
		const first = profile();
		viewer.scene.addProfile(first);
		controller.setProfile(first);
		expect(listenerCount(first)).toEqual({ markerMoved: 1, widthChanged: 1 });

		controller.setProfile(null);
		expect(listenerCount(first)).toEqual({ markerMoved: 0, widthChanged: 0 });
		expect(controller.profile).toBeNull();

		const second = profile();
		viewer.scene.addProfile(second);
		controller.setProfile(second);
		expect(listenerCount(second)).toEqual({ markerMoved: 1, widthChanged: 1 });

		controller.destroy();
		expect(listenerCount(second)).toEqual({ markerMoved: 0, widthChanged: 0 });
		expect(controller.profile).toBeNull();
	});

	it('releases a profile removed through the scene without a panel change', () => {
		const viewer = new ControllerViewer();
		const controller = new ProfileWindowController(viewer);
		const removed = profile();
		viewer.scene.addProfile(removed);
		controller.setProfile(removed);
		expect(listenerCount(removed).markerMoved).toBe(1);

		viewer.scene.removeProfile(removed);

		expect(controller.profile).toBeNull();
		expect(listenerCount(removed)).toEqual({ markerMoved: 0, widthChanged: 0 });
		expect(removed.disposed).toBe(true);
	});
});
