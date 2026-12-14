import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { InputHandler, canDeleteSelection, isTextEntryTarget } from '../../src/core/navigation/InputHandler.js';
import { computeScaleStep, isTransformableObject } from '../../src/core/tools/TransformationTool.js';
import { BoxVolume, SphereVolume, Volume } from '../../src/core/tools/Volume.js';
import { ClipVolume } from '../../src/core/tools/ClipVolume.js';
import { PolygonClipVolume } from '../../src/core/tools/PolygonClipVolume.js';
import { Profile } from '../../src/core/tools/Profile.js';
import { Measure } from '../../src/core/tools/Measure.js';
import { VolumeTool } from '../../src/core/tools/VolumeTool.js';
import { MeasuringTool } from '../../src/core/tools/MeasuringTool.js';
import { Scene } from '../../src/core/Scene.js';

function createHandler(): { handler: InputHandler; scene: THREE.Scene } {
	const domElement = {
		tabIndex: -1,
		clientWidth: 800,
		clientHeight: 600,
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	const viewer = {
		renderer: { domElement },
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	const handler = new InputHandler(viewer);
	const scene = new THREE.Scene();
	handler.scene = { scene, getActiveCamera: () => new THREE.PerspectiveCamera() };
	return { handler, scene };
}

function outlineOf(volume: THREE.Object3D): THREE.Object3D | undefined {
	return volume.parent?.children.find((child) => child.name === 'selection_outline');
}

describe('canvas selection', () => {
	it('toggles selection state and the selection outline on a volume', () => {
		const { handler, scene } = createHandler();
		const volume = new BoxVolume();
		scene.add(volume);
		handler.registerSelectable(volume);

		const changes: string[] = [];
		handler.addEventListener('selection_changed', () => changes.push('changed'));

		handler.toggleSelection(volume);

		expect(handler.selection).toEqual([volume]);
		expect((volume as unknown as { selected?: boolean }).selected).toBe(true);
		expect(outlineOf(volume)?.visible ?? false).toBe(true);
		expect(changes).toHaveLength(1);

		handler.toggleSelection(volume);

		expect(handler.selection).toEqual([]);
		expect((volume as unknown as { selected?: boolean }).selected).toBe(false);
		expect(outlineOf(volume)).toBeUndefined();
		expect(changes).toHaveLength(2);
	});

	it('deselectAll clears every selected object', () => {
		const { handler, scene } = createHandler();
		const a = new BoxVolume();
		const b = new SphereVolume();
		scene.add(a, b);
		handler.registerSelectable(a);
		handler.registerSelectable(b);

		handler.toggleSelection(a);
		handler.toggleSelection(b);
		expect(handler.selection).toHaveLength(2);

		handler.deselectAll();

		expect(handler.selection).toEqual([]);
		expect((a as unknown as { selected?: boolean }).selected).toBe(false);
		expect((b as unknown as { selected?: boolean }).selected).toBe(false);
	});

	it('unregistering a removed object drops its selection and outline', () => {
		const { handler, scene } = createHandler();
		const volume = new BoxVolume();
		scene.add(volume);
		handler.registerSelectable(volume);
		handler.toggleSelection(volume);

		handler.unregisterSelectable(volume);

		expect(handler.selection).toEqual([]);
		expect((volume as unknown as { selected?: boolean }).selected).toBe(false);
		expect(outlineOf(volume)).toBeUndefined();
	});
});

describe('Delete/Backspace guard', () => {
	it('treats text-entry targets as owned by the browser', () => {
		expect(isTextEntryTarget({ tagName: 'INPUT' })).toBe(true);
		expect(isTextEntryTarget({ tagName: 'TEXTAREA' })).toBe(true);
		expect(isTextEntryTarget({ tagName: 'SELECT' })).toBe(true);
		expect(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
		expect(isTextEntryTarget({ tagName: 'DIV', closest: (selector: string) => (selector.includes('contenteditable') ? {} : null) })).toBe(true);
		expect(isTextEntryTarget({ tagName: 'CANVAS' })).toBe(false);
		expect(isTextEntryTarget(null)).toBe(false);
	});

	it('allows deletion only with a selection and no tool-owned drag', () => {
		const selection = [{ name: 'Box Volume' }];
		expect(canDeleteSelection({ selection })).toBe(true);
		expect(canDeleteSelection({ selection: [] })).toBe(false);
		expect(canDeleteSelection(null)).toBe(false);
		expect(canDeleteSelection({ selection, drag: { object: selection[0] } })).toBe(false);
		expect(canDeleteSelection({ selection }, { tagName: 'INPUT' })).toBe(false);
		expect(canDeleteSelection({ selection }, { tagName: 'CANVAS' }, { tagName: 'INPUT' })).toBe(false);
		expect(canDeleteSelection({ selection }, { tagName: 'CANVAS' })).toBe(true);
	});
});

describe('transformable type gating', () => {
	it('accepts scene objects and rejects point clouds/arbitrary nodes', () => {
		const camera = new THREE.PerspectiveCamera();
		expect(isTransformableObject(new BoxVolume())).toBe(true);
		expect(isTransformableObject(new SphereVolume())).toBe(true);
		expect(isTransformableObject(new ClipVolume())).toBe(true);

		// Measurements/profiles store raw points; transforms would not survive
		// measurement math or SaveProject round-trips.
		expect(isTransformableObject(new Profile())).toBe(false);
		expect(isTransformableObject(new Measure())).toBe(false);
		// Screen-space polygons have no local matrix driving their clip region.
		expect(isTransformableObject(new PolygonClipVolume(camera))).toBe(false);
		expect(isTransformableObject(new THREE.Mesh())).toBe(false);
		expect(isTransformableObject({ pointcloud: true })).toBe(false);
		expect(isTransformableObject(null)).toBe(false);
	});
});

describe('polygon clip picking', () => {
	function makePolygon(): { polygon: PolygonClipVolume; camera: THREE.PerspectiveCamera } {
		const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
		camera.position.set(0, 0, 5);
		camera.lookAt(0, 0, 0);
		camera.updateMatrixWorld();

		const polygon = new PolygonClipVolume(camera);
		for (const [x, y] of [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]]) {
			const marker = new THREE.Mesh();
			marker.position.set(x, y, 0);
			polygon.markers.push(marker);
		}
		return { polygon, camera };
	}

	it('hits inside the screen-space polygon after projecting the ray', () => {
		const { polygon, camera } = makePolygon();
		const raycaster = new THREE.Raycaster(camera.position.clone(), new THREE.Vector3(0, 0, -1));
		const intersects: THREE.Intersection[] = [];

		polygon.raycast(raycaster, intersects);

		expect(intersects).toHaveLength(1);
		expect(intersects[0].object).toBe(polygon);
		expect(Number.isFinite(intersects[0].distance)).toBe(true);
		expect(Number.isFinite(intersects[0].point.x)).toBe(true);
	});

	it('misses rays outside the polygon', () => {
		const { polygon } = makePolygon();
		// Parallel to the image plane, far outside the polygon's NDC projection.
		const raycaster = new THREE.Raycaster(new THREE.Vector3(10, 10, 5), new THREE.Vector3(1, 0, 0));
		const intersects: THREE.Intersection[] = [];

		polygon.raycast(raycaster, intersects);

		expect(intersects).toHaveLength(0);
	});
});

describe('scene swap overlays', () => {
	type ViewerEvent = { type: string; oldScene?: Scene; scene?: Scene };

	function createViewer(scene: Scene) {
		const listeners = new Map<string, Array<(event: ViewerEvent) => void>>();
		const viewer = {
			scene,
			renderer: { getSize: () => new THREE.Vector2(800, 600) },
			inputHandler: {
				registerInteractiveScene: () => {},
				addEventListener: () => {},
				startDragging: () => {},
			},
			addEventListener(type: string, listener: (event: ViewerEvent) => void) {
				const list = listeners.get(type) ?? [];
				list.push(listener);
				listeners.set(type, list);
			},
			removeEventListener(type: string, listener: (event: ViewerEvent) => void) {
				const list = listeners.get(type) ?? [];
				listeners.set(type, list.filter((candidate) => candidate !== listener));
			},
			dispatchEvent(event: ViewerEvent) {
				for (const listener of listeners.get(event.type) ?? []) listener(event);
			},
			setScene(next: Scene) {
				const oldScene = viewer.scene;
				viewer.scene = next;
				viewer.dispatchEvent({ type: 'scene_changed', oldScene, scene: next });
			},
		};
		return viewer;
	}

	const overlayVolumes = (tool: VolumeTool): Volume[] =>
		tool.scene.children.filter((child): child is Volume => child instanceof Volume);
	const overlayMeasurements = (tool: MeasuringTool): Measure[] =>
		tool.scene.children.filter((child): child is Measure => child instanceof Measure);

	it('mirrors only the active scene after A -> B -> A', () => {
		const sceneA = new Scene();
		const aVolume = new BoxVolume();
		aVolume.name = 'A volume';
		sceneA.addVolume(aVolume);
		const aMeasure = new Measure();
		aMeasure.name = 'A measure';
		sceneA.addMeasurement(aMeasure);

		const sceneB = new Scene();
		const bVolume = new SphereVolume();
		bVolume.name = 'B volume';
		sceneB.addVolume(bVolume);
		const bMeasure = new Measure();
		bMeasure.name = 'B measure';
		sceneB.addMeasurement(bMeasure);

		const viewer = createViewer(sceneA);
		const volumeTool = new VolumeTool(viewer);
		const measuringTool = new MeasuringTool(viewer);

		expect(overlayVolumes(volumeTool)).toEqual([aVolume]);
		expect(overlayMeasurements(measuringTool)).toEqual([aMeasure]);

		viewer.setScene(sceneB);
		expect(overlayVolumes(volumeTool)).toEqual([bVolume]);
		expect(overlayMeasurements(measuringTool)).toEqual([bMeasure]);

		viewer.setScene(sceneA);
		expect(overlayVolumes(volumeTool)).toEqual([aVolume]);
		expect(overlayMeasurements(measuringTool)).toEqual([aMeasure]);
		expect(overlayVolumes(volumeTool)).not.toContain(bVolume);
		expect(overlayMeasurements(measuringTool)).not.toContain(bMeasure);
		expect(volumeTool.scene.children).not.toContain(bVolume);
		expect(measuringTool.scene.children).not.toContain(bMeasure);

		// Retired-scene objects stay usable and listeners follow the active scene.
		aVolume.scale.set(2, 2, 2);
		expect(aVolume.getVolume()).toBe(8);
		expect(aMeasure.parent).toBe(measuringTool.scene);
		const aSecond = new BoxVolume();
		aSecond.name = 'A second';
		sceneA.addVolume(aSecond);
		expect(overlayVolumes(volumeTool)).toEqual([aVolume, aSecond]);
	});
});

describe('scale drag anchoring', () => {
	const oppositeFace = (object: THREE.Object3D, axisIndex: number): number => {
		const box = (object as THREE.Object3D & { boundingBox?: THREE.Box3 }).boundingBox!;
		const extent = box.getSize(new THREE.Vector3()).getComponent(axisIndex) / 2;
		const point = new THREE.Vector3();
		point.setComponent(axisIndex, -extent);
		object.updateMatrixWorld(true);
		return point.applyMatrix4(object.matrixWorld).getComponent(axisIndex);
	};

	it.each([
		['box', () => new BoxVolume(), 1],
		['sphere unit', () => new SphereVolume(), 2],
		['sphere larger', () => new SphereVolume(), 2],
		['sphere smaller', () => new SphereVolume(), 2],
	])('keeps the opposite %s face fixed when scaling by drag', (_label, create, extent) => {
		const volume = create();
		const initialScale = _label === 'sphere larger' ? 2 : _label === 'sphere smaller' ? 0.25 : 1;
		volume.scale.setScalar(initialScale);
		volume.position.set(3, -2, 5);

		const before = oppositeFace(volume, 0);
		const step = computeScaleStep(volume, 0, 1.25);
		expect(step).not.toBeNull();

		volume.scale.x = step!.scale;
		volume.position.x += step!.centerShift;
		const after = oppositeFace(volume, 0);

		expect(step!.scale).toBeCloseTo(initialScale + 1.25 / extent, 6);
		expect(after).toBeCloseTo(before, 6);
	});

	it('uses the clamped scale change when the minimum is hit', () => {
		const volume = new BoxVolume();
		volume.scale.setScalar(0.2);
		const step = computeScaleStep(volume, 0, -1);
		expect(step).not.toBeNull();
		expect(step!.scale).toBe(0.1);
		expect(step!.centerShift).toBeCloseTo(-0.05, 6);
	});

	it('returns null without a local bounding box', () => {
		expect(computeScaleStep(new THREE.Object3D(), 0, 1)).toBeNull();
	});
});

describe('sphere volume math', () => {
	it('computes 4/3*pi*r^3 for uniform scale', () => {
		const sphere = new SphereVolume();
		sphere.scale.setScalar(2);
		expect(sphere.getVolume()).toBeCloseTo((4 / 3) * Math.PI * 8, 10);
	});

	it('computes the ellipsoid volume for non-uniform scale and documents it', () => {
		const sphere = new SphereVolume();
		sphere.scale.set(2, 3, 4);
		expect(sphere.getVolume()).toBeCloseTo((4 / 3) * Math.PI * 24, 10);
	});

	it('keeps box volume equal to the unit-box scale product', () => {
		const box = new BoxVolume();
		box.scale.set(2, 3, 4);
		expect(box.getVolume()).toBeCloseTo(24, 10);
	});
});
