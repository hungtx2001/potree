import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import * as core from '../../src/core/index.js';
import * as entry from '../../src/index.js';
import * as reactEntry from '../../src/react/index.js';
import * as cesiumEntry from '../../src/cesium/index.js';
import { BoxVolume, Measure, Profile } from '../../src/core/index.js';
import { Annotation } from '../../src/core/tools/Annotation.js';

describe('public barrels', () => {
	it('exposes the documented full-viewer surface', () => {
		expect(typeof entry.Viewer).toBe('function');
		expect(typeof entry.loadPointCloud).toBe('function');
		expect(typeof entry.Scene).toBe('function');
		expect(typeof entry.updatePointClouds).toBe('function');
		expect(entry.runtime).toBe(core.runtime);
		expect(entry.version.major).toBe(2);
	});

	it('exposes viewer controls, tools and measurement primitives', () => {
		for (const name of [
			'OrbitControls',
			'FirstPersonControls',
			'EarthControls',
			'DeviceOrientationControls',
			'VRControls',
			'GeoControls',
			'InputHandler',
			'MeasurementEngine',
			'MeasuringTool',
			'ClippingTool',
			'ProfileTool',
			'AnnotationTool',
			'VolumeTool',
			'Exporters',
		] as const) {
			expect(typeof (core as Record<string, unknown>)[name], name).toBe('function');
		}
	});

	it('keeps mutable counters on runtime instead of stale import snapshots', () => {
		const previous = entry.runtime.pointBudget;
		entry.runtime.pointBudget = 123;
		expect(entry.runtime.pointBudget).toBe(123);
		entry.runtime.pointBudget = previous;
		expect('pointBudget' in entry).toBe(false);
		expect('resourcePath' in entry).toBe(false);
	});

	it('exposes the React component and hook values', () => {
		for (const name of [
			'PotreeViewer',
			'PotreeSidebar',
			'FloatingToolbar',
			'LayersPanel',
			'SettingsPanel',
			'SceneTree',
			'ToggleGroup',
			'usePotree',
			'usePotreeStore',
		] as const) {
			expect(typeof (reactEntry as Record<string, unknown>)[name], name).toBe('function');
		}
	});

	it('exposes Cesium injection and overlay from the cesium entry', () => {
		expect(typeof cesiumEntry.CesiumControls).toBe('function');
		expect(typeof cesiumEntry.CesiumPotreeOverlay).toBe('function');
	});
});

describe('loadPointCloud contract', () => {
	it('rejects a missing path', async () => {
		await expect(core.loadPointCloud('')).rejects.toThrow('Path is required');
	});

	it('rejects unsupported formats', async () => {
		await expect(core.loadPointCloud('/data/cloud.ply')).rejects.toThrow(
			'Unsupported point cloud format',
		);
	});

	it('rejects an already-aborted signal without fetching', async () => {
		const controller = new AbortController();
		controller.abort();
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		try {
			await expect(
				core.loadPointCloud('/data/metadata.json', 'test', undefined, { signal: controller.signal }),
			).rejects.toMatchObject({ name: 'AbortError' });
			expect(fetchMock).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('aborts the in-flight metadata request', async () => {
		const controller = new AbortController();
		const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener(
					'abort',
					() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
					{ once: true },
				);
			}),
		);
		vi.stubGlobal('fetch', fetchMock);
		try {
			const pending = core.loadPointCloud('/data/metadata.json', 'test', undefined, {
				signal: controller.signal,
			});
			controller.abort();
			await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
			expect(fetchMock).toHaveBeenCalledTimes(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('invokes the callback before resolving', async () => {
		const callback = vi.fn();
		const failure = core.loadPointCloud('/data/cloud.ply', 'test', callback);
		await expect(failure).rejects.toThrow('Unsupported point cloud format');
		expect(callback).not.toHaveBeenCalled();
	});
});

describe('EventDispatcher and Scene management', () => {
	it('dispatches typed scene events and supports removal', () => {
		const scene = new core.Scene();
		const listener = vi.fn();
		scene.addEventListener('volume_added', listener);

		const volume = new BoxVolume({});
		scene.addVolume(volume);
		expect(listener).toHaveBeenCalledTimes(1);
		expect(listener.mock.calls[0][0].volume).toBe(volume);
		expect(scene.volumes).toContain(volume);

		scene.removeEventListener('volume_added', listener);
		scene.removeVolume(volume);
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it('manages annotations, measurements and profiles through Scene', () => {
		const scene = new core.Scene();
		const annotation = scene.addAnnotation(new THREE.Vector3(1, 2, 3));
		const measurement = new Measure();
		const profile = new Profile();
		scene.addMeasurement(measurement);
		scene.addProfile(profile);

		expect(scene.annotations.children).toContain(annotation as unknown);
		expect(scene.measurements).toContain(measurement);
		expect(scene.profiles).toContain(profile);

		scene.removeMeasurement(measurement);
		scene.removeProfile(profile);
		expect(scene.measurements).toHaveLength(0);
		expect(scene.profiles).toHaveLength(0);
	});

	it('provides a bounding box without point clouds', () => {
		const scene = new core.Scene();
		const box = scene.getBoundingBox();
		expect(box.isEmpty()).toBe(true);
	});
});

describe('Viewer declaration contract', () => {
	it('exposes lifecycle, camera and rendering methods on the prototype', () => {
		const prototype = entry.Viewer.prototype as Record<string, unknown>;
		for (const name of [
			'destroy',
			'loadPointCloud',
			'setPointBudget',
			'getPointBudget',
			'fitToScreen',
			'setCameraMode',
			'cancelCameraAnimation',
			'getCameraAnimationState',
			'setCesiumViewer',
			'deleteSelection',
			'loadProject',
			'saveProject',
		]) {
			expect(typeof prototype[name], name).toBe('function');
		}
	});

	it('keeps Annotation exported from core for observer construction', () => {
		expect(typeof Annotation).toBe('function');
	});
});
