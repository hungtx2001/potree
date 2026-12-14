import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ClipMethod, ClipTask } from '../../src/core/types.js';
import { Scene } from '../../src/core/Scene.js';
import { BoxVolume, SphereVolume } from '../../src/core/tools/Volume.js';
import { ClipVolume } from '../../src/core/tools/ClipVolume.js';
import { PolygonClipVolume } from '../../src/core/tools/PolygonClipVolume.js';
import { saveProject } from '../../src/viewer/SaveProject.js';
import { loadProject } from '../../src/viewer/LoadProject.js';

interface ClipMode {
	clipTask: ClipTask;
	clipMethod: ClipMethod;
}

function fakeViewer(mode: ClipMode = { clipTask: ClipTask.HIGHLIGHT, clipMethod: ClipMethod.INSIDE_ANY }) {
	const state: ClipMode & { classifications: Record<string, unknown> } = {
		...mode,
		classifications: {}
	};

	const viewer = {
		scene: new Scene(),
		get classifications() {
			return state.classifications;
		},
		setClassifications(value: Record<string, unknown>) {
			state.classifications = value;
		},
		getClipTask: () => state.clipTask,
		setClipTask: (value: ClipTask) => {
			state.clipTask = value;
		},
		getClipMethod: () => state.clipMethod,
		setClipMethod: (value: ClipMethod) => {
			state.clipMethod = value;
		}
	};

	return { viewer, state };
}

function perspectiveCamera(): THREE.PerspectiveCamera {
	const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 1000);
	camera.position.set(1, 2, 3);
	camera.lookAt(0, 0, 0);
	camera.updateProjectionMatrix();
	camera.updateMatrixWorld(true);
	camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
	return camera;
}

function polygonVolume(ndc: number[][]): PolygonClipVolume {
	const volume = new PolygonClipVolume(perspectiveCamera());
	for (const point of ndc) {
		volume.addMarker();
		volume.markers[volume.markers.length - 1].position.fromArray(point);
	}
	volume.initialized = true;
	volume.name = 'roundtrip-polygon';
	return volume;
}

function insidePolygon(point: { x: number; y: number }, vertices: number[][]): boolean {
	let inside = false;
	for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
		const [xi, yi] = vertices[i];
		const [xj, yj] = vertices[j];
		if ((yi > point.y) !== (yj > point.y) && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi) {
			inside = !inside;
		}
	}
	return inside;
}

function project(worldViewProj: THREE.Matrix4, x: number, y: number, z: number): { x: number; y: number } | null {
	const projected = new THREE.Vector4(x, y, z, 1).applyMatrix4(worldViewProj);
	if (projected.w === 0) return null;
	return { x: projected.x / projected.w, y: projected.y / projected.w };
}

function polygonMembership(volume: PolygonClipVolume): boolean[] {
	const world = new THREE.Matrix4();
	const wvp = new THREE.Matrix4()
		.multiplyMatrices(volume.projMatrix, volume.viewMatrix)
		.multiply(world);
	const vertices = volume.markers.map((marker) => marker.position.toArray());
	const results: boolean[] = [];

	for (let x = -2; x <= 2; x += 0.5) {
		for (let y = -2; y <= 2; y += 0.5) {
			for (let z = -2; z <= 2; z += 1) {
				const ndc = project(wvp, x, y, z);
				if (ndc) results.push(insidePolygon(ndc, vertices));
			}
		}
	}

	return results;
}

function boxMembership(volume: BoxVolume): boolean[] {
	volume.updateMatrixWorld(true);
	const inverse = volume.matrixWorld.clone().invert();
	const half = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
	const results: boolean[] = [];

	for (let x = -8; x <= 8; x += 1) {
		for (let y = -4; y <= 8; y += 2) {
			for (let z = -4; z <= 8; z += 2) {
				const local = new THREE.Vector3(x, y, z).applyMatrix4(inverse);
				results.push(half.containsPoint(local));
			}
		}
	}

	return results;
}

describe('project save/load of clipping state', () => {
	it('round-trips box and polygon clip volumes plus the clip task/method', async () => {
		const source = fakeViewer({ clipTask: ClipTask.SHOW_INSIDE, clipMethod: ClipMethod.INSIDE_ALL });

		const boxA = new BoxVolume({ clip: true });
		boxA.name = 'box-a';
		boxA.position.set(1.5, -2, 3);
		boxA.rotation.set(0, 0, Math.PI / 6);
		boxA.scale.set(10, 4, 6);
		source.viewer.scene.addVolume(boxA);

		const boxB = new BoxVolume({ clip: true });
		boxB.name = 'box-b';
		boxB.position.set(-4, 2, 1);
		boxB.rotation.set(0.3, -0.2, 0.4);
		boxB.scale.set(2, 8, 3);
		boxB.visible = false;
		source.viewer.scene.addVolume(boxB);

		const ndc = [
			[-0.6, -0.6, 0],
			[0.6, -0.6, 0],
			[0.6, 0.6, 0],
			[-0.6, 0.6, 0]
		];
		const polygon = polygonVolume(ndc);
		source.viewer.scene.addPolygonClipVolume(polygon);

		const saved = saveProject(source.viewer);
		const restored = JSON.parse(JSON.stringify(saved));

		expect(saved.settings.clipTask).toBe(ClipTask.SHOW_INSIDE);
		expect(saved.settings.clipMethod).toBe(ClipMethod.INSIDE_ALL);
		expect(saved.volumes).toHaveLength(2);
		expect(saved.polygonClipVolumes).toHaveLength(1);

		const savedBox = restored.volumes.find((volume: { uuid: string }) => volume.uuid === boxA.uuid);
		expect(savedBox).toMatchObject({
			type: 'BoxVolume',
			name: 'box-a',
			position: [1.5, -2, 3],
			scale: [10, 4, 6],
			clip: true,
			visible: true
		});

		const savedPolygon = restored.polygonClipVolumes[0];
		expect(savedPolygon.markers).toEqual(ndc);
		expect(savedPolygon.initialized).toBe(true);
		expect(savedPolygon.camera.type).toBe('PerspectiveCamera');
		expect(savedPolygon.viewMatrix).toEqual(Array.from(polygon.viewMatrix.elements));
		expect(savedPolygon.projMatrix).toEqual(Array.from(polygon.projMatrix.elements));

		const target = fakeViewer();
		await loadProject(target.viewer, restored);

		expect(target.viewer.scene.volumes).toHaveLength(2);
		const loadedBoxes = target.viewer.scene.volumes as BoxVolume[];
		const loadedA = loadedBoxes.find((volume) => volume.uuid === boxA.uuid);
		const loadedB = loadedBoxes.find((volume) => volume.uuid === boxB.uuid);
		expect(loadedA).toBeInstanceOf(BoxVolume);
		expect(loadedA?.constructor.name).toBe('BoxVolume');
		expect(loadedA?.name).toBe('box-a');
		expect(loadedA?.clip).toBe(true);
		expect(loadedA?.position.toArray()).toEqual([1.5, -2, 3]);
		expect(loadedA?.rotation.toArray().slice(0, 3)).toEqual(boxA.rotation.toArray().slice(0, 3));
		expect(loadedA?.scale.toArray()).toEqual([10, 4, 6]);
		expect(loadedB?.visible).toBe(false);
		expect(loadedB?.rotation.toArray().slice(0, 3)).toEqual(boxB.rotation.toArray().slice(0, 3));

		expect(target.viewer.scene.polygonClipVolumes).toHaveLength(1);
		const loadedPolygon = target.viewer.scene.polygonClipVolumes[0];
		expect(loadedPolygon.uuid).toBe(polygon.uuid);
		expect(loadedPolygon.name).toBe('roundtrip-polygon');
		expect(loadedPolygon.initialized).toBe(true);
		expect(loadedPolygon.markers.map((marker) => marker.position.toArray())).toEqual(ndc);
		expect(loadedPolygon.viewMatrix.elements).toEqual(polygon.viewMatrix.elements);
		expect(loadedPolygon.projMatrix.elements).toEqual(polygon.projMatrix.elements);
		expect(loadedPolygon.camera.type).toBe('PerspectiveCamera');
		expect(loadedPolygon.camera.position.toArray()).toEqual(polygon.camera.position.toArray());

		expect(target.state.clipTask).toBe(ClipTask.SHOW_INSIDE);
		expect(target.state.clipMethod).toBe(ClipMethod.INSIDE_ALL);

		// Rendered-result equivalence at the CPU level: the shader clips by
		// `proj * view * world` and polygon NDC membership; both must be unchanged.
		const originalMembership = polygonMembership(polygon);
		const loadedMembership = polygonMembership(loadedPolygon);
		expect(loadedMembership).toEqual(originalMembership);
		expect(originalMembership).toContain(true);
		expect(originalMembership).toContain(false);

		expect(boxMembership(loadedA as BoxVolume)).toEqual(boxMembership(boxA));
		expect(boxMembership(loadedB as BoxVolume)).toEqual(boxMembership(boxB));

		// Loading the same project twice must not duplicate clip volumes.
		await loadProject(target.viewer, restored);
		expect(target.viewer.scene.volumes).toHaveLength(2);
		expect(target.viewer.scene.polygonClipVolumes).toHaveLength(1);
	});

	it('uses stable volume type strings independent of minified class names', async () => {
		const source = fakeViewer();

		const sphere = new SphereVolume({ clip: true });
		sphere.name = 'sphere-a';
		sphere.position.set(2, 3, 4);
		sphere.scale.set(2.5, 2.5, 2.5);
		source.viewer.scene.addVolume(sphere);

		const clip = new ClipVolume();
		clip.name = 'clip-a';
		clip.position.set(-1, 0, 2);
		clip.scale.set(3, 4, 5);
		// ClipVolume is a transform helper, not a Volume subclass; a project
		// consumer may still place it in scene.volumes, which saveProject maps.
		(source.viewer.scene.volumes as unknown as unknown[]).push(clip);

		const saved = saveProject(source.viewer);
		const restored = JSON.parse(JSON.stringify(saved));
		expect(saved.volumes.map((volume: { type: string }) => volume.type)).toEqual([
			'SphereVolume',
			'ClipVolume'
		]);

		const target = fakeViewer();
		await loadProject(target.viewer, restored);

		const loadedSphere = target.viewer.scene.volumes.find((volume) => volume.uuid === sphere.uuid);
		expect(loadedSphere).toBeInstanceOf(SphereVolume);
		expect(loadedSphere).not.toBeInstanceOf(BoxVolume);
		expect(loadedSphere?.name).toBe('sphere-a');
		expect(loadedSphere?.position.toArray()).toEqual([2, 3, 4]);
		expect(loadedSphere?.scale.toArray()).toEqual([2.5, 2.5, 2.5]);
		expect(loadedSphere?.getVolume()).toBeCloseTo(sphere.getVolume(), 12);
		expect(loadedSphere?.getVolume()).toBeCloseTo((4 / 3) * Math.PI * 2.5 ** 3, 12);

		const loadedClip = target.viewer.scene.volumes.find((volume) => volume.uuid === clip.uuid);
		expect(loadedClip).toBeInstanceOf(ClipVolume);
		expect(loadedClip?.name).toBe('clip-a');
		expect(loadedClip?.position.toArray()).toEqual([-1, 0, 2]);
		expect(loadedClip?.scale.toArray()).toEqual([3, 4, 5]);
	});

	it('restores a ZXY screen clip rotation order and world matrix', async () => {
		const source = fakeViewer();
		const screenClip = new BoxVolume({ clip: true });
		screenClip.name = 'screen-clip-zxy';
		screenClip.position.set(5, -2, 1);
		screenClip.scale.set(4, 2, 3);
		screenClip.rotation.order = 'ZXY';
		screenClip.rotation.set(0.35, -0.6, 1.2);
		source.viewer.scene.addVolume(screenClip);
		screenClip.updateMatrixWorld(true);

		const saved = saveProject(source.viewer);
		const restored = JSON.parse(JSON.stringify(saved));

		expect(restored.volumes[0].rotation).toHaveLength(4);
		expect(restored.volumes[0].rotation[3]).toBe('ZXY');

		const target = fakeViewer();
		await loadProject(target.viewer, restored);

		const loaded = target.viewer.scene.volumes[0] as BoxVolume;
		expect(loaded.rotation.order).toBe('ZXY');
		expect(loaded.rotation.toArray().slice(0, 3)).toEqual(screenClip.rotation.toArray().slice(0, 3));

		loaded.updateMatrixWorld(true);
		screenClip.matrixWorld.elements.forEach((value, index) => {
			expect(loaded.matrixWorld.elements[index]).toBeCloseTo(value, 12);
		});

		// The old 3-argument set() restored XYZ; that matrix is observably different.
		const wrongOrder = new BoxVolume({ clip: true });
		wrongOrder.position.copy(screenClip.position);
		wrongOrder.scale.copy(screenClip.scale);
		wrongOrder.rotation.set(0.35, -0.6, 1.2, 'XYZ');
		wrongOrder.updateMatrixWorld(true);
		expect(wrongOrder.matrixWorld.elements).not.toEqual(loaded.matrixWorld.elements);

		// Clip membership, not just Euler angles, must survive the round-trip.
		const expectedMembership = boxMembership(screenClip);
		const loadedMembership = boxMembership(loaded);
		expect(expectedMembership).toContain(true);
		expect(expectedMembership).toContain(false);
		expect(loadedMembership).toEqual(expectedMembership);
		expect(boxMembership(wrongOrder)).not.toEqual(expectedMembership);
	});

	it('restores every clip task/method combination', async () => {
		const combinations: Array<[ClipTask, ClipMethod]> = [
			[ClipTask.NONE, ClipMethod.INSIDE_ANY],
			[ClipTask.HIGHLIGHT, ClipMethod.INSIDE_ALL],
			[ClipTask.SHOW_OUTSIDE, ClipMethod.INSIDE_ANY]
		];

		for (const [clipTask, clipMethod] of combinations) {
			const source = fakeViewer({ clipTask, clipMethod });
			const data = JSON.parse(JSON.stringify(saveProject(source.viewer)));
			expect(data.settings.clipTask).toBe(clipTask);
			expect(data.settings.clipMethod).toBe(clipMethod);

			const target = fakeViewer();
			await loadProject(target.viewer, data);
			expect(target.state.clipTask).toBe(clipTask);
			expect(target.state.clipMethod).toBe(clipMethod);
		}
	});

	it('loads legacy projects without polygon clip data', async () => {
		const source = fakeViewer();
		const box = new BoxVolume({ clip: true });
		box.name = 'legacy-box';
		box.position.set(2, 0, 0);
		source.viewer.scene.addVolume(box);

		const data = JSON.parse(JSON.stringify(saveProject(source.viewer)));
		delete data.polygonClipVolumes;
		delete data.settings.clipTask;
		delete data.settings.clipMethod;

		const target = fakeViewer({ clipTask: ClipTask.SHOW_OUTSIDE, clipMethod: ClipMethod.INSIDE_ALL });
		await loadProject(target.viewer, data);

		expect(target.viewer.scene.volumes).toHaveLength(1);
		expect(target.viewer.scene.polygonClipVolumes).toHaveLength(0);
		expect(target.state.clipTask).toBe(ClipTask.SHOW_OUTSIDE);
		expect(target.state.clipMethod).toBe(ClipMethod.INSIDE_ALL);
	});
});
