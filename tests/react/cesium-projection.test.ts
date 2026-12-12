import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
	CesiumControls,
	computeCesiumCameraFrame,
	flyToCameraHeight,
	headingPitchBetween,
	verticalFovDegrees,
	type CesiumCameraLike,
	type CesiumEllipsoidLike,
	type CesiumProjection,
} from '../../src/core/navigation/CesiumControls.js';

const RAD = Math.PI / 180;

/** Linear fake ellipsoid: ECEF-ish metres -> radians at 1e-6 rad/m. */
const ellipsoid: CesiumEllipsoidLike = {
	cartesianToCartographic(cart, result) {
		const out = result ?? { longitude: 0, latitude: 0, height: 0 };
		out.longitude = cart.x * 1e-6 * Math.PI / 180;
		out.latitude = cart.y * 1e-6 * Math.PI / 180;
		out.height = cart.z;
		return out;
	},
};

/** Linear fake CRS where scene metres = degrees * scale + offset. */
const projection: CesiumProjection = {
	toScene: {
		forward: ([lon, lat]) => [lon * 1e5 + 1000, lat * 1e5 + 2000],
	},
	toMap: {
		forward: ([x, y]) => [(x - 1000) / 1e5, (y - 2000) / 1e5],
	},
};

describe('computeCesiumCameraFrame', () => {
	it('projects position, look target and up point into scene space', () => {
		const pose = {
			positionWC: { x: 100, y: 200, z: 50 },
			directionWC: { x: 1, y: 0, z: 0 },
			upWC: { x: 0, y: 0, z: 1 },
		};

		const frame = computeCesiumCameraFrame(pose, ellipsoid, projection);
		expect(frame).not.toBeNull();
		expect(frame!.position).toEqual([1010, 2020, 50]);
		// dir * 100 -> x 200 -> lon 2e-4 -> 1020
		expect(frame!.target).toEqual([1020, 2020, 50]);
		// up * 100 -> z 150
		expect(frame!.up).toEqual([1010, 2020, 150]);
		expect(frame!.yaw).toBeCloseTo(-Math.PI / 2, 10);
		expect(frame!.pitch).toBeCloseTo(0, 10);
		expect(frame!.radius).toBe(50);
	});

	it('handles a downward-looking camera and computes radius from height', () => {
		const frame = computeCesiumCameraFrame(
			{
				positionWC: { x: 0, y: 0, z: 500 },
				directionWC: { x: 0, y: 0, z: -1 },
				upWC: { x: 1, y: 0, z: 0 },
			},
			ellipsoid,
			projection
		);
		expect(frame).not.toBeNull();
		expect(frame!.yaw).toBeNull();
		expect(frame!.pitch).toBeCloseTo(-Math.PI / 2, 10);
		expect(frame!.radius).toBe(500);
	});

	it('returns null when the projection rejects or the ellipsoid cannot project', () => {
		const failingProjection: CesiumProjection = {
			toScene: { forward: () => null },
			toMap: { forward: () => null },
		};
		const pose = {
			positionWC: { x: 1, y: 2, z: 3 },
			directionWC: { x: 1, y: 0, z: 0 },
			upWC: { x: 0, y: 0, z: 1 },
		};
		expect(computeCesiumCameraFrame(pose, ellipsoid, failingProjection)).toBeNull();
		expect(
			computeCesiumCameraFrame(pose, { cartesianToCartographic: () => undefined }, projection)
		).toBeNull();
	});

	it('reuses caller-provided output and scratch containers', () => {
		const out = {
			position: [0, 0, 0] as [number, number, number],
			target: [0, 0, 0] as [number, number, number],
			up: [0, 0, 0] as [number, number, number],
			yaw: null as number | null,
			pitch: 0,
			radius: 1,
		};
		const scratch = {
			position: { x: 0, y: 0, z: 0 },
			target: { x: 0, y: 0, z: 0 },
			up: { x: 0, y: 0, z: 0 },
			cartPos: { longitude: 0, latitude: 0, height: 0 },
			cartTarget: { longitude: 0, latitude: 0, height: 0 },
			cartUp: { longitude: 0, latitude: 0, height: 0 },
			degPos: [0, 0] as [number, number],
			degTarget: [0, 0] as [number, number],
			degUp: [0, 0] as [number, number],
		};
		const first = computeCesiumCameraFrame(
			{
				positionWC: { x: 10, y: 20, z: 30 },
				directionWC: { x: 1, y: 0, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
			},
			ellipsoid,
			projection,
			{ out, scratch }
		);
		const second = computeCesiumCameraFrame(
			{
				positionWC: { x: 30, y: 40, z: 50 },
				directionWC: { x: 0, y: 1, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
			},
			ellipsoid,
			projection,
			{ out, scratch }
		);
		expect(second).toBe(first);
		expect(first!.position).toEqual([1000 + 30 / 10, 2000 + 40 / 10, 50]);
	});
});

describe('verticalFovDegrees', () => {
	it('uses fovy unchanged', () => {
		expect(verticalFovDegrees({ fovy: 60 * RAD })).toBeCloseTo(60, 10);
	});

	it('derives vertical FOV from horizontal FOV and aspect', () => {
		const horizontal = 90 * RAD;
		const aspect = 2;
		const expected = 2 * Math.atan(Math.tan(horizontal / 2) / aspect) / RAD;
		expect(verticalFovDegrees({ fov: horizontal, aspectRatio: aspect })).toBeCloseTo(expected, 10);
	});

	it('rejects degenerate FOV', () => {
		expect(verticalFovDegrees(undefined)).toBeNull();
		expect(verticalFovDegrees({ fovy: 0 })).toBeNull();
		expect(verticalFovDegrees({ fovy: Math.PI })).toBeNull();
	});
});

describe('headingPitchBetween', () => {
	it('points north at heading 0 and east at +90 degrees', () => {
		const north = headingPitchBetween([10, 50, 0], [10, 51, 0]);
		expect(north.heading).toBeCloseTo(0, 10);

		const east = headingPitchBetween([10, 50, 0], [11, 50, 0]);
		expect(east.heading).toBeCloseTo(Math.PI / 2, 6);
	});

	it('reports negative pitch for a target below the camera', () => {
		const { pitch } = headingPitchBetween([10, 50, 100], [10.001, 50, 0]);
		expect(pitch).toBeLessThan(0);
	});

	it('normalizes antimeridian crossings', () => {
		const { heading } = headingPitchBetween([179.9, 0, 0], [-179.9, 0, 0]);
		expect(Math.abs(heading)).toBeCloseTo(Math.PI / 2, 6);
	});
});

describe('flyToCameraHeight', () => {
	it('fits a horizontal extent in a 90 degree vertical FOV', () => {
		expect(flyToCameraHeight(100, 90)).toBeCloseTo(50, 10);
	});

	it('never returns a non-positive height', () => {
		expect(flyToCameraHeight(0, 90)).toBe(1);
		expect(flyToCameraHeight(100, 0)).toBeGreaterThan(0);
	});
});

describe('CesiumControls lifecycle', () => {
	function makeFakeViewer() {
		const lookAt = vi.fn();
		const viewer = {
			renderer: {},
			setMoveSpeed: vi.fn(),
			setFOV: vi.fn(),
			getFOV: () => 60,
		};
		const scene = {
			view: {
				position: new THREE.Vector3(),
				yaw: 0,
				pitch: 0,
				radius: 1,
				direction: new THREE.Vector3(0, 1, 0),
			},
			cameraP: { position: new THREE.Vector3(), up: new THREE.Vector3(), lookAt },
			cameraO: null,
			getBoundingBox: () => new THREE.Box3(),
		};
		return { viewer, scene };
	}

	it('does not read window.Cesium and requires an injected library only for flyTo', () => {
		const { viewer, scene } = makeFakeViewer();
		const globalScope = globalThis as typeof globalThis & { Cesium?: unknown };
		// Any global access would throw, proving the constructor/update are injected-only.
		Object.defineProperty(globalScope, 'Cesium', {
			configurable: true,
			get() {
				throw new Error('CesiumControls read window.Cesium');
			},
		});

		const cesiumViewer = {
			scene: {
				globe: { ellipsoid },
				screenSpaceCameraController: { enableInputs: true },
			},
			camera: {
				positionWC: { x: 100, y: 200, z: 50 },
				directionWC: { x: 1, y: 0, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
				frustum: { fovy: 60 * RAD },
			},
		};

		const controls = new CesiumControls(
			viewer as unknown as never,
			cesiumViewer,
			projection,
			null
		);
		controls.setScene(scene as unknown as never);
		controls.update(0);

		expect(controls.Cesium).toBeNull();
		expect(scene.view.position.x).toBeCloseTo(1010, 10);
		expect(viewer.setFOV).toHaveBeenCalledWith(expect.closeTo(60, 6));

		controls.setToolActive(true);
		expect(cesiumViewer.scene.screenSpaceCameraController.enableInputs).toBe(false);
		controls.setToolActive(false);
		expect(cesiumViewer.scene.screenSpaceCameraController.enableInputs).toBe(true);

		controls.destroy();
		controls.destroy();
		expect(controls.enabled).toBe(false);
		expect(controls.cesiumViewer).toBeNull();
		delete globalScope.Cesium;
	});

	it('push-syncs a Potree view back into Cesium with injected Cartesian3.fromDegrees', () => {
		const { viewer, scene } = makeFakeViewer();
		const fromDegrees = vi.fn(() => ({ destination: true }));
		const setView = vi.fn();
		const cesiumViewer = {
			scene: {
				globe: { ellipsoid },
				screenSpaceCameraController: { enableInputs: true },
			},
			camera: {
				positionWC: { x: 0, y: 0, z: 0 },
				directionWC: { x: 1, y: 0, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
				setView,
			},
		};
		const controls = new CesiumControls(
			viewer as unknown as never,
			cesiumViewer,
			projection,
			{ Cartesian3: { fromDegrees } }
		);
		controls.setScene(scene as unknown as never);
		scene.view.position.set(1000, 2000, 10);
		scene.view.radius = 100;
		scene.view.direction.set(0, 1, 0);
		scene.view.yaw = -Math.PI / 2;
		scene.view.pitch = 0;

		// getBoundingBox in the fake scene is empty, so flyTo is a no-op but sync works.
		expect(controls.syncToCesium()).toBe(true);
		expect(fromDegrees).toHaveBeenCalled();
		expect(setView).toHaveBeenCalledWith(
			expect.objectContaining({
				orientation: expect.objectContaining({ roll: 0 }),
			})
		);
		controls.destroy();
	});

	it('rejects construction without a projection or Cesium viewer', () => {
		const { viewer } = makeFakeViewer();
		expect(() => new CesiumControls(viewer as unknown as never, null as never, projection)).toThrow(TypeError);
		expect(
			() =>
				new CesiumControls(
					viewer as unknown as never,
					{ scene: { globe: { ellipsoid }, screenSpaceCameraController: { enableInputs: true } }, camera: {} } as never,
					{} as never
				)
		).toThrow(TypeError);
	});
});

describe('CesiumCameraLike structural contract', () => {
	it('accepts viewer objects without a Cesium library', () => {
		const camera: CesiumCameraLike = {
			positionWC: { x: 0, y: 0, z: 0 },
			directionWC: { x: 1, y: 0, z: 0 },
			upWC: { x: 0, y: 0, z: 1 },
		};
		expect(camera.positionWC.x).toBe(0);
	});
});
