import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ClipMethod, LengthUnits } from '../../src/core/types.js';
import { Measure } from '../../src/core/tools/Measure.js';
import { Annotation } from '../../src/core/tools/Annotation.js';
import { CameraAnimation } from '../../src/core/tools/CameraAnimation.js';
import { Scene } from '../../src/core/Scene.js';
import { EventDispatcher } from '../../src/core/EventDispatcher.js';
import { Utils } from '../../src/core/utils/Utils.js';
import { saveProject } from '../../src/viewer/SaveProject.js';
import { loadProject } from '../../src/viewer/LoadProject.js';

const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('WebODM units restored from origin/feature/webodm-sync', () => {
	it('keeps the display-unit factors and the US survey foot', () => {
		expect(LengthUnits.METER).toEqual({ code: 'm', unitspermeter: 1.0 });
		expect(LengthUnits.FEET.unitspermeter).toBeCloseTo(3.28084, 12);
		expect(LengthUnits.FEET_US.unitspermeter).toBeCloseTo(3937 / 1200, 12);
		expect(LengthUnits.FEET_US.code).toBe('ft (US)');
		expect(LengthUnits.INCH.unitspermeter).toBeCloseTo(39.3701, 12);
	});

	it('formats a measurement added to a Scene without NaN after setLengthUnit', () => {
		const scene = new Scene();
		const measure = new Measure();
		measure.addMarker(vec(0, 0, 0));
		measure.addMarker(vec(10, 0, 0));
		scene.addMeasurement(measure);

		measure.showDistances = true;
		measure.update();
		expect(measure.edgeLabels[0].text).toBe('10.00 m');

		measure.lengthUnitDisplay = LengthUnits.FEET_US;
		measure.update();
		expect(measure.edgeLabels[0].text).toBe('32.81 ft (US)');
	});
});

describe('GLSL protocol constants', () => {
	it('matches CLIPMETHOD_INSIDE_ANY/ALL in pointcloud.vert', () => {
		// pointcloud.vert: #define CLIPMETHOD_INSIDE_ANY 0 / CLIPMETHOD_INSIDE_ALL 1
		expect(ClipMethod.INSIDE_ANY).toBe(0);
		expect(ClipMethod.INSIDE_ALL).toBe(1);
	});
});

describe('CameraAnimation playback lifecycle', () => {
	function fakeViewer() {
		const viewer = new EventDispatcher() as EventDispatcher & {
			scene: { scene: THREE.Scene; view: { position: THREE.Vector3; lookAt: (target: THREE.Vector3) => void } };
			renderer: unknown;
		};
		viewer.scene = { scene: new THREE.Scene(), view: { position: vec(0, 0, 0), lookAt: () => {} } };
		viewer.renderer = null;
		return viewer;
	}

	it('stop() removes only the playback listener and restores visibility', () => {
		const viewer = fakeViewer();
		const animation = new CameraAnimation(viewer);
		const baseline = viewer._listeners.update?.length ?? 0;

		animation.play();
		expect(viewer._listeners.update.length).toBe(baseline + 1);
		expect(animation.visible).toBe(false);

		animation.play();
		expect(viewer._listeners.update.length).toBe(baseline + 1);

		animation.stop();
		expect(viewer._listeners.update.length).toBe(baseline);
		expect(animation.visible).toBe(true);
		expect(animation.onPlay).toBeNull();
	});

	it('stop() is a no-op when playback is not running', () => {
		const viewer = fakeViewer();
		const animation = new CameraAnimation(viewer);
		const baseline = viewer._listeners.update?.length ?? 0;

		animation.stop();
		expect(viewer._listeners.update.length).toBe(baseline);
		expect(animation.visible).toBe(true);
	});
});

describe('project save/load of WebODM measurement and annotation fields', () => {
	it('round-trips kind, display, latlon, perpendicular normal and annotation link', async () => {
		const viewer = { scene: new Scene(), setClassifications: vi.fn() };
		const measure = new Measure();
		measure.addMarker(vec(0, 0, 0));
		measure.addMarker(vec(0, 0, 4));
		measure.kind = 'perpendicular';
		measure.display = 'latlon';
		measure.latlon = { lon: 9, lat: 50 };
		measure.normal = vec(0, 1, 0);
		viewer.scene.addMeasurement(measure);

		const annotation = new Annotation({ position: vec(1, 2, 3), title: 'POV', link: 'https://example.com/point' });
		viewer.scene.annotations.add(annotation);

		const data = saveProject(viewer);
		const savedMeasure = data.measurements[0];
		expect(savedMeasure.kind).toBe('perpendicular');
		expect(savedMeasure.display).toBe('latlon');
		expect(savedMeasure.latlon).toEqual({ lon: 9, lat: 50 });
		expect(savedMeasure.points).toHaveLength(3);
		// The reference saves the fitted normal relative to the first point (p0 + normal).
		expect(savedMeasure.points[2]).toEqual([0, 1, 0]);
		expect(data.annotations[0].link).toBe('https://example.com/point');

		const target = { scene: new Scene(), setClassifications: vi.fn() };
		await loadProject(target, {
			type: 'Potree',
			measurements: [savedMeasure],
			annotations: [data.annotations[0]]
		});

		const loaded = target.scene.measurements[0];
		expect(loaded.kind).toBe('perpendicular');
		expect(loaded.display).toBe('latlon');
		expect(loaded.latlon).toEqual({ lon: 9, lat: 50 });
		expect(loaded.points).toHaveLength(2);
		expect(loaded.normal?.toArray()).toEqual([0, 1, 0]);
		expect(target.scene.annotations.children[0].link).toBe('https://example.com/point');
	});
});

describe('Utils.findClosestGpsTime', () => {
	it('finds the nearest decoded GPS time across loaded nodes', () => {
		const sceneNode = { matrixWorld: new THREE.Matrix4() };
		const node = {
			geometryNode: {
				geometry: {
					attributes: {
						'gps-time': { array: new Float64Array([0.1, 0.55]), potree: { range: [0, 100] as [number, number] } },
						position: { array: new Float32Array([0, 0, 0, 10, 0, 0]) }
					}
				}
			},
			sceneNode
		};
		const viewer = { scene: { pointclouds: [{ root: node }] } };

		const result = Utils.findClosestGpsTime(53, viewer);
		expect(result?.index).toBe(1);
		expect(result?.position.toArray()).toEqual([10, 0, 0]);
	});

	it('returns null when no loaded node carries a GPS time attribute', () => {
		const viewer = { scene: { pointclouds: [{ root: { sceneNode: { matrixWorld: new THREE.Matrix4() } } }] } };
		expect(Utils.findClosestGpsTime(10, viewer)).toBeNull();
	});
});
