// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Three from 'three';

vi.mock('three', async (importOriginal) => {
	const actual = await importOriginal<typeof Three>();
	// Dynamic import avoids the vi.mock hoisting trap: the helper is only
	// resolved when the mocked module is first requested.
	const { FakeWebGLRenderer } = await import('../react/fake-three.js');
	return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

import * as THREE from 'three';
import * as TWEEN from '@tweenjs/tween.js';
import { Viewer } from '../../src/viewer/viewer.js';
import { CesiumControls, type CesiumProjection } from '../../src/core/navigation/CesiumControls.js';
import { CameraAnimation } from '../../src/core/tools/CameraAnimation.js';

function createContainer(): HTMLDivElement {
	const container = document.createElement('div');
	container.style.width = '640px';
	container.style.height = '480px';
	document.body.appendChild(container);
	return container;
}

function createViewer(): Viewer {
	const viewer = new Viewer(createContainer(), { useDefaultRenderLoop: false, noDragAndDrop: true });
	viewer.scene.view.position.set(0, 0, 10);
	viewer.scene.view.yaw = 0;
	viewer.scene.view.pitch = 0;
	viewer.scene.view.radius = 10;
	viewer.scene.cameraP.aspect = 1;
	viewer.scene.cameraP.updateProjectionMatrix();
	return viewer;
}

function boxNode(
	center = new THREE.Vector3(100, 100, 0),
	half = 5
): THREE.Object3D & { boundingBox: THREE.Box3 } {
	return Object.assign(new THREE.Object3D(), {
		boundingBox: new THREE.Box3(
			center.clone().sub(new THREE.Vector3(half, half, half)),
			center.clone().add(new THREE.Vector3(half, half, half))
		),
	});
}

function tweenOf(viewer: Viewer): any {
	return (viewer as unknown as { _cameraAnimation: any })._cameraAnimation.tween;
}

function finishTween(tween: any): void {
	TWEEN.update(tween._startTime + tween._duration + 1);
}

afterEach(() => {
	TWEEN.removeAll();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe('Viewer fly-to lifecycle', () => {
	it('snaps immediately for duration 0 and reports completion', () => {
		const viewer = createViewer();
		const node = boxNode();
		const center = node.boundingBox!.getCenter(new THREE.Vector3());
		const started = vi.fn();
		const finished = vi.fn();
		viewer.addEventListener('focusing_started', started);
		viewer.addEventListener('focusing_finished', finished);

		viewer.zoomTo(node, 1, 0);

		expect(started).toHaveBeenCalledTimes(1);
		expect(finished).toHaveBeenCalledTimes(1);
		expect(viewer.isCameraAnimationRunning()).toBe(false);
		expect(viewer.getCameraAnimationState()).toMatchObject({
			running: false,
			cancelled: false,
			completed: true,
		});
		expect(viewer.scene.view.getPivot().distanceTo(center)).toBeLessThan(1e-6);
	});

	it('a new fly-to supersedes the old tween instead of stacking them', () => {
		const viewer = createViewer();
		const first = boxNode(new THREE.Vector3(10, 10, 0), 2);
		const second = boxNode(new THREE.Vector3(-40, -40, 0), 4);
		const cancelled = vi.fn();
		viewer.addEventListener('focusing_cancelled', cancelled);

		viewer.zoomTo(first, 1, 1000);
		const firstTween = tweenOf(viewer);
		viewer.zoomTo(second, 1, 1000);
		const secondTween = tweenOf(viewer);

		expect(secondTween).not.toBe(firstTween);
		expect(cancelled).toHaveBeenCalledTimes(1);
		expect(cancelled.mock.calls[0][0].reason).toBe('superseded');
		expect(viewer.isCameraAnimationRunning()).toBe(true);

		finishTween(secondTween);

		const center = second.boundingBox!.getCenter(new THREE.Vector3());
		expect(viewer.scene.view.getPivot().distanceTo(center)).toBeLessThan(1e-5);
		expect(viewer.getCameraAnimationState()).toMatchObject({
			running: false,
			cancelled: false,
			completed: true,
		});
	});

	it('cancel stops the tween and no stale frame moves the camera afterwards', () => {
		const viewer = createViewer();
		const node = boxNode();
		viewer.zoomTo(node, 1, 1000);
		const tween = tweenOf(viewer);

		// Mid-flight.
		TWEEN.update(tween._startTime + 400);
		const positionDuring = viewer.scene.view.position.clone();
		expect(positionDuring.distanceTo(new THREE.Vector3(0, 0, 10))).toBeGreaterThan(1);

		viewer.cancelCameraAnimation('test-cancel');
		const positionAfterCancel = viewer.scene.view.position.clone();

		// Both the direct tween and the global clock must leave the camera alone.
		tween.update(tween._startTime + tween._duration + 1);
		TWEEN.update(tween._startTime + tween._duration + 10);

		expect(viewer.isCameraAnimationRunning()).toBe(false);
		expect(viewer.getCameraAnimationState()).toMatchObject({
			running: false,
			cancelled: true,
			completed: false,
			reason: 'test-cancel',
		});
		expect(viewer.scene.view.position.distanceTo(positionAfterCancel)).toBeLessThan(1e-12);
		expect(viewer.cancelCameraAnimation()).toBe(false);
	});

	it('user camera input cancels playback', () => {
		const viewer = createViewer();
		viewer.zoomTo(boxNode(), 1, 1000);

		viewer.getControls().dispatchEvent({ type: 'start' });

		expect(viewer.isCameraAnimationRunning()).toBe(false);
		expect(viewer.getCameraAnimationState()).toMatchObject({ cancelled: true, reason: 'input' });
	});

	it('navigation mode switch cancels playback', () => {
		const viewer = createViewer();
		viewer.zoomTo(boxNode(), 1, 1000);

		viewer.setControls(viewer.fpControls);

		expect(viewer.isCameraAnimationRunning()).toBe(false);
		expect(viewer.getCameraAnimationState()).toMatchObject({
			cancelled: true,
			reason: 'controls_changed',
		});
	});

	it('dataset change cancels playback', () => {
		const viewer = createViewer();
		viewer.zoomTo(boxNode(), 1, 1000);

		const pointcloud = {
			boundingBox: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
			matrixWorld: new THREE.Matrix4(),
			updateMatrixWorld: () => {},
		};
		viewer.scene.addPointCloud(pointcloud as never);

		expect(viewer.isCameraAnimationRunning()).toBe(false);
		expect(viewer.getCameraAnimationState()).toMatchObject({
			cancelled: true,
			reason: 'scene_changed',
		});
	});

	it('destroy cancels playback and removes every input hook', () => {
		const viewer = createViewer();
		viewer.zoomTo(boxNode(), 1, 1000);
		const tween = tweenOf(viewer);
		expect(TWEEN.getAll()).toContain(tween);

		viewer.destroy();

		expect(viewer.isCameraAnimationRunning()).toBe(false);
		expect(viewer.getCameraAnimationState()).toMatchObject({ cancelled: true, reason: 'destroy' });
		expect(TWEEN.getAll()).not.toContain(tween);
		expect(viewer.dispatchEvent({ type: 'mousewheel' })).toBeUndefined();
	});

	it('orthographic fitting drives view.radius, not the perspective distance', () => {
		const viewer = createViewer();
		viewer.setCameraMode(1);
		viewer.scene.cameraP.aspect = 2;
		viewer.scene.cameraP.updateProjectionMatrix();
		const node = boxNode(new THREE.Vector3(20, 30, 0), 5);
		const radius = node.boundingBox!.getBoundingSphere(new THREE.Sphere()).radius;

		viewer.zoomTo(node, 1, 0);

		const center = node.boundingBox!.getCenter(new THREE.Vector3());
		expect(viewer.scene.view.getPivot().distanceTo(center)).toBeLessThan(1e-6);
		expect(viewer.scene.view.radius).toBeCloseTo(radius * 2, 6);
	});
});

describe('CesiumControls ownership', () => {
	const projection: CesiumProjection = {
		toScene: { forward: ([lon, lat]) => [lon * 1e5, lat * 1e5] },
		toMap: { forward: ([x, y]) => [x / 1e5, y / 1e5] },
	};

	function makeCesium() {
		return {
			scene: {
				globe: {
					ellipsoid: {
						cartesianToCartographic(cart: { x: number; y: number; z: number }, out?: any) {
							const result = out ?? { longitude: 0, latitude: 0, height: 0 };
							result.longitude = cart.x / 1e6;
							result.latitude = cart.y / 1e6;
							result.height = cart.z;
							return result;
						},
					},
				},
				screenSpaceCameraController: { enableInputs: true },
			},
			camera: {
				positionWC: { x: 0, y: 0, z: 0 },
				directionWC: { x: 1, y: 0, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
				frustum: { fovy: (60 * Math.PI) / 180 },
			},
		};
	}

	it('does not overwrite a running Potree fly-to', () => {
		const viewer = createViewer();
		const cesium = makeCesium();
		const controls = new CesiumControls(viewer as never, cesium as never, projection, null);
		controls.setScene(viewer.scene as never);

		viewer.zoomTo(boxNode(), 1, 1000);
		const before = viewer.scene.view.position.clone();
		controls.update(0.016);

		expect(viewer.scene.view.position.distanceTo(before)).toBeLessThan(1e-12);

		viewer.cancelCameraAnimation('test');
		controls.destroy();
	});

	it('destroy detaches itself from the input handler and is idempotent', () => {
		const viewer = createViewer();
		const cesium = makeCesium();
		const controls = new CesiumControls(viewer as never, cesium as never, projection, null);
		const remove = vi.fn();
		viewer.inputHandler.removeInputListener = remove;
		viewer.inputHandler.cesiumControls = controls;

		controls.destroy();
		controls.destroy();

		expect(remove).toHaveBeenCalledWith(controls);
		expect(viewer.inputHandler.cesiumControls).toBeNull();
		expect(controls.enabled).toBe(false);
		expect(cesium.scene.screenSpaceCameraController.enableInputs).toBe(true);
	});

	it('keeps the pushed Potree radius until the Cesium camera actually moves', () => {
		const viewer = createViewer();
		const cesium = makeCesium();
		const setView = vi.fn();
		Object.assign(cesium.camera, { setView });
		viewer.scene.view.position.set(1000, 2000, 50);
		viewer.scene.view.yaw = -Math.PI / 2;
		viewer.scene.view.pitch = -Math.PI / 4;
		viewer.scene.view.radius = 123;

		const controls = new CesiumControls(
			viewer as never,
			cesium as never,
			projection,
			{ Cartesian3: { fromDegrees: () => ({}) } }
		);
		controls.setScene(viewer.scene as never);
		expect(controls.syncToCesium()).toBe(true);
		expect(setView).toHaveBeenCalledTimes(1);

		// Static Cesium camera: the radius from the Potree push is preserved.
		controls.update(0.016);
		expect(viewer.scene.view.radius).toBeCloseTo(123, 6);
		controls.update(0.016);
		expect(viewer.scene.view.radius).toBeCloseTo(123, 6);

		// A real Cesium move invalidates it; height-derived radius takes over.
		cesium.camera.positionWC.x += 1;
		controls.update(0.016);
		expect(viewer.scene.view.radius).not.toBeCloseTo(123, 6);

		controls.destroy();
	});

	it('tool activation transfers input from Cesium to the Potree canvas', () => {
		const viewer = createViewer();
		const cesium = makeCesium();
		const controls = new CesiumControls(viewer as never, cesium as never, projection, null);

		controls.setToolActive(true);
		expect(cesium.scene.screenSpaceCameraController.enableInputs).toBe(false);
		expect(viewer.renderer.domElement.style.pointerEvents).toBe('auto');

		controls.setToolActive(false);
		expect(cesium.scene.screenSpaceCameraController.enableInputs).toBe(true);
		expect(viewer.renderer.domElement.style.pointerEvents).toBe('none');

		controls.destroy();
	});
});

describe('CameraAnimation update hook', () => {
	it('skips hidden animations and rebuilds the path only when dirty', () => {
		const viewer = createViewer();
		const animation = new CameraAnimation(viewer);
		animation.setVisible(false);
		const updatePath = vi.spyOn(animation, 'updatePath');
		viewer.dispatchEvent({ type: 'update' });
		expect(updatePath).not.toHaveBeenCalled();

		animation.createControlPoint();
		animation.setVisible(true);
		viewer.dispatchEvent({ type: 'update' });
		expect(updatePath).toHaveBeenCalledTimes(1);

		updatePath.mockClear();
		viewer.dispatchEvent({ type: 'update' });
		expect(updatePath).not.toHaveBeenCalled();

		animation.destroy();
		viewer.destroy();
	});
});
