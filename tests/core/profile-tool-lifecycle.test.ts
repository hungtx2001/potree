// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Scene } from '../../src/core/Scene.js';
import { EventDispatcher } from '../../src/core/EventDispatcher.js';
import { Profile } from '../../src/core/tools/Profile.js';
import { ProfileTool } from '../../src/core/tools/ProfileTool.js';

class FakeViewer extends EventDispatcher {
	renderer: {
		domElement: HTMLCanvasElement;
		getSize: (target: THREE.Vector2) => THREE.Vector2;
	};
	scene: Scene;
	inputHandler: {
		drag: { object: unknown } | null;
		registerInteractiveScene: (scene: unknown) => void;
		unregisterInteractiveScene: (scene: unknown) => void;
		startDragging: (object: unknown) => void;
	};
	showAnnotations = true;

	constructor() {
		super();
		this.renderer = {
			domElement: document.createElement('canvas'),
			getSize: (target) => target.set(800, 600),
		};
		this.scene = new Scene();
		this.inputHandler = {
			drag: null,
			registerInteractiveScene: () => {},
			unregisterInteractiveScene: () => {},
			startDragging: (object) => {
				// Production InputHandler.startDragging always installs a record, even for null.
				this.inputHandler.drag = { object };
			},
		};
	}
}

function click(viewer: FakeViewer, button: 0 | 2): void {
	viewer.renderer.domElement.dispatchEvent(new MouseEvent('mouseup', { button, bubbles: true }));
}

function profileMeshes(viewer: FakeViewer, tool: ProfileTool): unknown[] {
	return tool.scene.children.filter((child) => child instanceof Profile);
}

describe('ProfileTool insertion lifecycle', () => {
	it('removes an abandoned profile on Escape without removing completed profiles', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);

		const abandoned = tool.startInsertion({ name: 'Abandoned' });
		expect(viewer.scene.profiles).toEqual([abandoned]);
		expect(profileMeshes(viewer, tool)).toHaveLength(1);

		viewer.dispatchEvent({ type: 'cancel_insertions' });

		expect(viewer.scene.profiles).toHaveLength(0);
		expect(profileMeshes(viewer, tool)).toHaveLength(0);
		expect(tool.activeInsertion).toBeNull();
		expect(viewer.inputHandler.drag).toBeNull();
		// A second cancel is a no-op (listeners were detached exactly once).
		viewer.dispatchEvent({ type: 'cancel_insertions' });
		expect(viewer.scene.profiles).toHaveLength(0);
	});

	it('cancels the active insertion directly and keeps two-point profiles', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);

		const profile = tool.startInsertion({ name: 'Complete' });
		click(viewer, 0);
		click(viewer, 0);
		tool.cancel();

		expect(profile.points).toHaveLength(2);
		expect(viewer.scene.profiles).toEqual([profile]);
		expect(profileMeshes(viewer, tool)).toHaveLength(1);
		expect(tool.activeInsertion).toBeNull();
	});

	it('starts a new insertion by cancelling the previous incomplete one', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);

		const first = tool.startInsertion({ name: 'First' });
		const second = tool.startInsertion({ name: 'Second' });

		expect(viewer.scene.profiles).toEqual([second]);
		expect(viewer.scene.profiles).not.toContain(first);
		expect(profileMeshes(viewer, tool)).toEqual([second]);
		expect(tool.activeInsertion?.profile).toBe(second);
	});

	it('detaches viewer listeners and disposes completed profiles on destroy', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);
		tool.startInsertion({ name: 'Doomed' });
		const completed = new Profile();
		completed.addMarker(new THREE.Vector3(0, 0, 0));
		completed.addMarker(new THREE.Vector3(0, 5, 0));
		viewer.scene.addProfile(completed);

		const destroyable = viewer as unknown as { _isDestroyed: boolean };
		destroyable._isDestroyed = true;
		viewer.dispatchEvent({ type: 'cancel_insertions' });

		const toolState = tool as unknown as { _destroyed: boolean };
		// The abandoned insertion is gone; the completed profile is disposed by the
		// tool teardown even though the scene still lists it until the viewer nulls it.
		expect(viewer.scene.profiles).toEqual([completed]);
		expect(completed.disposed).toBe(true);
		expect(completed.spheres).toHaveLength(0);
		expect(toolState._destroyed).toBe(true);
		expect(viewer._listeners.update ?? []).toHaveLength(0);
		expect(viewer._listeners['render.pass.perspective_overlay'] ?? []).toHaveLength(0);
		expect(viewer._listeners.scene_changed ?? []).toHaveLength(0);
	});

	it('mirrors the active scene profiles on scene change', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);
		const first = new Profile();
		viewer.scene.addProfile(first);
		expect(profileMeshes(viewer, tool)).toEqual([first]);

		const nextScene = new Scene();
		const second = new Profile();
		nextScene.addProfile(second);
		const oldScene = viewer.scene;
		viewer.scene = nextScene;
		viewer.dispatchEvent({ type: 'scene_changed', oldScene, scene: nextScene });

		expect(profileMeshes(viewer, tool)).toEqual([second]);
		// The retired scene still owns its profile; the swap only detaches the mesh.
		expect(first.disposed).toBe(false);
		expect(first.spheres).toHaveLength(0);
	});

	it('detaches marker listeners when a marker is removed', () => {
		const profile = new Profile();
		profile.addMarker(new THREE.Vector3(0, 0, 0));
		profile.addMarker(new THREE.Vector3(0, 5, 0));
		const sphere = profile.spheres[0];
		const markerState = sphere as unknown as { _listeners: Record<string, unknown[]> };
		expect(markerState._listeners.drag?.length).toBe(1);

		profile.removeMarker(0);

		expect(markerState._listeners.drag ?? []).toHaveLength(0);
		expect(markerState._listeners.mouseover ?? []).toHaveLength(0);
		expect(profile.spheres).toHaveLength(1);
	});

	it('keeps profile geometry intact across an A->B->A scene swap', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);
		const profile = new Profile();
		profile.addMarker(new THREE.Vector3(0, 0, 0));
		profile.addMarker(new THREE.Vector3(0, 5, 0));
		viewer.scene.addProfile(profile);

		const sceneA = viewer.scene;
		const sceneB = new Scene();
		viewer.scene = sceneB;
		viewer.dispatchEvent({ type: 'scene_changed', oldScene: sceneA, scene: sceneB });
		// Detach only: the old scene still owns the profile until it is removed.
		expect(profile.disposed).toBe(false);
		expect(profile.spheres).toHaveLength(2);
		expect(profileMeshes(viewer, tool)).toHaveLength(0);

		viewer.scene = sceneA;
		viewer.dispatchEvent({ type: 'scene_changed', oldScene: sceneB, scene: sceneA });

		expect(profile.disposed).toBe(false);
		expect(profile.spheres).toHaveLength(2);
		expect(profile.edges).toHaveLength(1);
		expect(profileMeshes(viewer, tool)).toEqual([profile]);
		const raycaster = new THREE.Raycaster(
			new THREE.Vector3(0, 0, 10),
			new THREE.Vector3(0, 0, -1)
		);
		expect(() => profile.raycast(raycaster, [])).not.toThrow();
		profile.update();
		profile.setWidth(4);
		expect(profile.getWidth()).toBe(4);
		expect(profile.boxes[0].scale.z).toBe(4);
	});

	it('rebuilds meshes if an explicitly disposed profile is added back', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);
		const profile = new Profile();
		profile.addMarker(new THREE.Vector3(0, 0, 0));
		profile.addMarker(new THREE.Vector3(0, 5, 0));
		viewer.scene.addProfile(profile);

		viewer.scene.removeProfile(profile);
		expect(profile.disposed).toBe(true);
		expect(profile.spheres).toHaveLength(0);

		viewer.scene.addProfile(profile);

		expect(profile.disposed).toBe(false);
		expect(profile.spheres).toHaveLength(2);
		expect(profileMeshes(viewer, tool)).toEqual([profile]);
	});

	it('disposes a profile removed through Scene even without a ProfileTool', () => {
		const scene = new Scene();
		const profile = new Profile();
		profile.addMarker(new THREE.Vector3(0, 0, 0));
		profile.addMarker(new THREE.Vector3(0, 5, 0));
		scene.addProfile(profile);

		scene.removeProfile(profile);

		expect(scene.profiles).toHaveLength(0);
		expect(profile.disposed).toBe(true);
		expect(profile.spheres).toHaveLength(0);
	});

	it('disposes a completed profile removed from the scene', () => {
		const viewer = new FakeViewer();
		const tool = new ProfileTool(viewer);
		const completed = new Profile();
		completed.addMarker(new THREE.Vector3(0, 0, 0));
		completed.addMarker(new THREE.Vector3(0, 5, 0));
		viewer.scene.addProfile(completed);
		const available = () => profileMeshes(viewer, tool).length;
		expect(available()).toBe(1);

		viewer.scene.removeProfile(completed);

		expect(available()).toBe(0);
		expect(completed.disposed).toBe(true);
		expect(completed.spheres).toHaveLength(0);
	});
});
