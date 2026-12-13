// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Three from 'three';

vi.mock('three', async (importOriginal) => {
	const actual = await importOriginal<typeof Three>();
	// Dynamic import avoids the vi.mock hoisting trap: the helper is only
	// resolved when the mocked module is first requested.
	const { FakeWebGLRenderer } = await import('./fake-three.js');
	return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

import { Viewer } from '../../src/viewer/viewer.js';

function createContainer() {
	const container = document.createElement('div');
	container.style.width = '640px';
	container.style.height = '480px';
	document.body.appendChild(container);
	return container;
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe('Viewer container scoping', () => {
	it('adds potree_container once and removes it on destroy only when it added it', () => {
		const container = createContainer();
		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });

		expect(container.classList.contains('potree_container')).toBe(true);
		expect(container.querySelectorAll('canvas')).toHaveLength(1);

		viewer.destroy();
		expect(container.classList.contains('potree_container')).toBe(false);
		expect(container.querySelectorAll('canvas')).toHaveLength(0);
	});

	it('keeps a pre-existing potree_container class after destroy', () => {
		const container = createContainer();
		container.classList.add('potree_container');
		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });

		viewer.destroy();
		expect(container.classList.contains('potree_container')).toBe(true);
	});
});

describe('Viewer.destroy', () => {
	it('cancels active insertions and clears drag before teardown', () => {
		const container = createContainer();
		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });
		const cancel = vi.fn();
		viewer.addEventListener('cancel_insertions', cancel);
		viewer.inputHandler.drag = { object: { name: 'pending' } };

		viewer.destroy();

		expect(cancel).toHaveBeenCalledTimes(1);
		expect(viewer.inputHandler.drag).toBeNull();
	});

	it('is idempotent and stops the render loop', () => {
		const container = createContainer();
		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });
		const renderer = viewer.renderer;
		const setAnimationLoop = vi.spyOn(renderer, 'setAnimationLoop');
		const dispose = vi.spyOn(renderer, 'dispose');

		viewer.destroy();
		expect(setAnimationLoop).toHaveBeenCalledWith(null);
		expect(dispose).toHaveBeenCalledTimes(1);

		expect(() => viewer.destroy()).not.toThrow();
		expect(dispose).toHaveBeenCalledTimes(1);
	});

	it('detaches Cesium controls and restores input', () => {
		const container = createContainer();
		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });

		const ellipsoid = {
			cartesianToCartographic: (cart: { x: number; y: number; z: number }, out?: any) => {
				const result = out ?? { longitude: 0, latitude: 0, height: 0 };
				result.longitude = cart.x / 1e6;
				result.latitude = cart.y / 1e6;
				result.height = cart.z;
				return result;
			},
		};
		const ssc = { enableInputs: true };
		const cesiumViewer = {
			scene: { globe: { ellipsoid }, screenSpaceCameraController: ssc },
			camera: {
				positionWC: { x: 0, y: 0, z: 0 },
				directionWC: { x: 1, y: 0, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
			},
		};
		const projection = {
			toScene: { forward: ([lon, lat]: [number, number]) => [lon * 1e5, lat * 1e5] },
			toMap: { forward: ([x, y]: [number, number]) => [x / 1e5, y / 1e5] },
		};

		const controls = viewer.setCesiumViewer(cesiumViewer, projection, null, {});
		expect(controls).not.toBeNull();
		expect(viewer.cesiumControls).toBe(controls);
		expect(ssc.enableInputs).toBe(true);

		viewer.destroy();
		expect(viewer.cesiumControls).toBeNull();
		expect(ssc.enableInputs).toBe(true);
		expect(viewer.inputHandler.cesiumControls).toBeNull();
	});

	it('rejects a utmZone override without an explicit datum', () => {
		const container = createContainer();
		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });
		const projection = { toScene: { forward: () => [0, 0] }, toMap: { forward: () => [0, 0] } };
		const cesiumViewer = {
			scene: {
				globe: { ellipsoid: { cartesianToCartographic: () => null } },
				screenSpaceCameraController: { enableInputs: true },
			},
			camera: {},
		};

		expect(() => viewer.setCesiumViewer(cesiumViewer, projection, null, { utmZone: 32 })).toThrow(
			/options\.datum is required/
		);
		viewer.destroy();
	});
});

describe('Viewer WebGL context', () => {
	it('requests a WebGL2 context for three r163+', () => {
		const container = createContainer();
		const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');

		const viewer = new Viewer(container, { useDefaultRenderLoop: false, noDragAndDrop: true });
		expect(getContext).toHaveBeenCalledWith('webgl2', expect.any(Object));

		viewer.destroy();
	});
});
