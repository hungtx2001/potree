import { test, expect, type Page } from '@playwright/test';

interface Vec3Like {
	toArray(): number[];
	set(x: number, y: number, z: number): void;
}

interface SaveableVolume {
	uuid: string;
	name?: string;
	clip?: boolean;
	visible?: boolean;
	position: Vec3Like;
	rotation: Vec3Like;
	scale: Vec3Like;
	getVolume?(): number;
}

interface SavedVolume {
	uuid: string;
	name?: string;
	type?: string;
	position?: number[];
	scale?: number[];
	clip?: boolean;
}

interface SavedProject {
	settings?: { clipTask?: number; clipMethod?: number };
	volumes?: SavedVolume[];
	polygonClipVolumes?: unknown[];
}

interface SaveablePolygon {
	uuid: string;
	name?: string;
	initialized?: boolean;
	markers: Array<{ position: Vec3Like }>;
	viewMatrix: { elements: number[]; copy(matrix: unknown): void };
	projMatrix: { elements: number[]; copy(matrix: unknown): void };
	addMarker(): void;
}

interface ProfilePoint {
	toArray(): number[];
	clone(): ProfilePoint;
	set(x: number, y: number, z: number): unknown;
}

interface ProfileLike {
	uuid: string;
	name: string;
	points: ProfilePoint[];
	addMarker(point: unknown): void;
}

interface AnnotationLike {
	uuid: string;
	title: { toString(): string };
	position: { toArray(): number[] };
}

interface RoundTripScene {
	volumes: SaveableVolume[];
	polygonClipVolumes: SaveablePolygon[];
	pointclouds: Array<{ name: string }>;
	profiles: ProfileLike[];
	annotations: { children: AnnotationLike[] };
	getBoundingBox(): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
	getActiveCamera(): { matrixWorldInverse: unknown; projectionMatrix: unknown };
	addVolume(volume: unknown): void;
	removeVolume(volume: unknown): void;
	removeAllClipVolumes(): void;
	removeAllPointClouds(): void;
}

interface RoundTripViewer {
	scene: RoundTripScene;
	renderer: { domElement: EventTarget };
	clippingTool?: { startInsertion(args: { type: string }): SaveablePolygon };
	profileTool?: { startInsertion(args: { name?: string }): ProfileLike };
	annotationTool?: { startInsertion(args: { title?: string; position?: number[] }): AnnotationLike };
	setClipTask(value: number): void;
	setClipMethod(value: number): void;
	getClipTask(): number;
	getClipMethod(): number;
	saveProject(): SavedProject;
	loadProject(url: string): Promise<void>;
	update(delta: number, timestamp: number): void;
	render(): void;
	dispatchEvent(event: { type: string }): void;
}

interface VolumeSnapshot {
	uuid: string;
	name?: string;
	clip?: boolean;
	visible?: boolean;
	position: number[];
	rotation: number[];
	scale: number[];
	kind?: string;
	volumeValue?: number;
}

interface PolygonSnapshot {
	uuid: string;
	name?: string;
	initialized?: boolean;
	markers: number[][];
	viewMatrix: number[];
	projMatrix: number[];
}

interface ClipStateSnapshot {
	boxes: number;
	polygons: number;
	task: number | null;
	method: number | null;
}

interface ProfileSnapshot {
	uuid: string;
	name: string;
	points: number[][];
}

interface AnnotationSnapshot {
	uuid: string;
	title: string;
	position: number[];
}

interface ProjectSnapshot {
	shape: { count: number; boxes: number; polygons: number; profiles: number; annotations: number; spheres: number };
	pointclouds: string[];
	volumes: VolumeSnapshot[];
	polygons: PolygonSnapshot[];
	profiles: ProfileSnapshot[];
	annotations: AnnotationSnapshot[];
	clipState: ClipStateSnapshot;
	clipTask: number;
	clipMethod: number;
	saved: SavedProject;
	createdDiagnostics?: { clipEffect: number; savedClipTask?: number; sameModule?: boolean };
}

function expectNumbers(actual: number[], expected: number[]): void {
	expect(actual).toHaveLength(expected.length);
	expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 12));
}

async function waitLoaded(page: Page): Promise<void> {
	await page.waitForFunction(() => window.__potreeUi?.ready === true && window.__potreeUi?.loaded === true);
	await expect
		.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading, { timeout: 60_000 })
		.toBe(0);
	await page.waitForTimeout(500);
}

test('clip volumes and clip mode survive save, destroy and load', async ({ page }) => {
	test.setTimeout(180_000);

	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));

	await page.goto('/ui.html');
	await waitLoaded(page);

	const distUrl = '/@fs' + process.cwd() + '/dist/potree.js';
	const created = await page.evaluate(async (bundleUrl): Promise<ProjectSnapshot> => {
		// Same Vite-served bundle the page imports; the shape is the package's
		// exported volume classes.
		const pkg = (await import(/* @vite-ignore */ bundleUrl)) as {
			BoxVolume: new () => SaveableVolume;
			SphereVolume: new () => SaveableVolume;
		};
		const api = window.__potreeUi!;
		const viewer = api.viewer as unknown as RoundTripViewer;
		const volumeKind = (volume: unknown): string => {
			if (volume instanceof pkg.SphereVolume) return 'SphereVolume';
			if (volume instanceof pkg.BoxVolume) return 'BoxVolume';
			return 'other';
		};
		const scene = viewer.scene;
		const bounds = scene.getBoundingBox();
		const size = {
			x: bounds.max.x - bounds.min.x,
			y: bounds.max.y - bounds.min.y,
			z: bounds.max.z - bounds.min.z
		};
		const center = {
			x: (bounds.min.x + bounds.max.x) / 2,
			y: (bounds.min.y + bounds.max.y) / 2,
			z: (bounds.min.z + bounds.max.z) / 2
		};

		// Two box clip volumes with distinct geometry, plus one screen-clip-style
		// rotated box (the screen tool also emits a BoxVolume with `clip: true`).
		api.addPresetVolume();
		const boxA = scene.volumes[scene.volumes.length - 1];
		boxA.name = 'roundtrip-box-a';
		boxA.clip = true;
		boxA.visible = true;
		boxA.position.set(center.x, center.y, center.z);
		boxA.scale.set(Math.max(1, size.x * 0.35), Math.max(1, size.y * 0.35), Math.max(1, size.z));
		boxA.rotation.set(0, 0, 0);

		api.addPresetVolume();
		const boxB = scene.volumes[scene.volumes.length - 1];
		boxB.name = 'roundtrip-box-b';
		boxB.clip = true;
		boxB.visible = true;
		boxB.position.set(center.x, center.y, center.z);
		boxB.scale.set(Math.max(1, size.x * 0.5), Math.max(1, size.y * 0.4), Math.max(1, size.z));
		boxB.rotation.set(0, 0, Math.PI / 7);

		// Sphere volume from the same bundle instance SaveProject checks with
		// `instanceof`; the class name is minified there.
		const sameModule = scene.volumes[0] instanceof pkg.BoxVolume;
		const sphere = new pkg.SphereVolume();
		sphere.name = 'roundtrip-sphere';
		sphere.clip = false;
		sphere.visible = true;
		sphere.position.set(center.x, center.y + Math.max(1, size.y * 0.5), center.z);
		const radius = Math.max(0.5, size.x * 0.1);
		sphere.scale.set(radius, radius, radius);
		scene.addVolume(sphere);

		// Polygon clip volume through the real tool path, then pin its NDC markers
		// so the serialized geometry is deterministic.
		const polygon = viewer.clippingTool!.startInsertion({ type: 'polygon' });
		while (polygon.markers.length < 4) polygon.addMarker();
		viewer.dispatchEvent({ type: 'cancel_insertions' });
		polygon.name = 'roundtrip-polygon';
		polygon.initialized = true;
		const ndc = [
			[-0.6, -0.6, 0],
			[0.6, -0.6, 0],
			[0.6, 0.6, 0],
			[-0.6, 0.6, 0]
		];
		polygon.markers.forEach((marker, index) => marker.position.set(ndc[index][0], ndc[index][1], ndc[index][2]));
		const camera = scene.getActiveCamera();
		polygon.viewMatrix.copy(camera.matrixWorldInverse);
		polygon.projMatrix.copy(camera.projectionMatrix);

		// A completed height profile (two markers) and one annotation, so the
		// project-load assertion covers every scene collection C01 names.
		const profile = viewer.profileTool!.startInsertion({ name: 'roundtrip-profile' });
		profile.addMarker(profile.points[0].clone().set(center.x - size.x * 0.2, center.y, center.z));
		profile.addMarker(profile.points[0].clone().set(center.x + size.x * 0.2, center.y, center.z));
		viewer.dispatchEvent({ type: 'cancel_insertions' });

		viewer.annotationTool!.startInsertion({
			title: 'roundtrip-annotation',
			position: [center.x, center.y, center.z]
		});
		viewer.renderer.domElement.dispatchEvent(new MouseEvent('mouseup', { button: 0 }));

		viewer.setClipTask(2); // SHOW_INSIDE
		viewer.setClipMethod(1); // INSIDE_ALL
		// `capture` only draws; the clip task reaches materials in update().
		viewer.update(0, performance.now());
		api.capture('before-save');
		viewer.setClipTask(0);
		viewer.update(0, performance.now());
		api.capture('created-unclipped');
		viewer.setClipTask(2);
		viewer.update(0, performance.now());
		api.capture('created-clipped');

		const saved = viewer.saveProject();
		return {
			shape: {
				count: scene.volumes.length,
				boxes: scene.volumes.filter((volume) => volume instanceof pkg.BoxVolume && volume.clip).length,
				spheres: scene.volumes.filter((volume) => volume instanceof pkg.SphereVolume).length,
				polygons: scene.polygonClipVolumes.length,
				profiles: scene.profiles.length,
				annotations: scene.annotations.children.length
			},
			pointclouds: scene.pointclouds.map((cloud) => cloud.name),
			volumes: scene.volumes.map((volume) => ({
				uuid: volume.uuid,
				name: volume.name,
				clip: volume.clip,
				visible: volume.visible,
				position: volume.position.toArray(),
				rotation: volume.rotation.toArray().slice(0, 3),
				scale: volume.scale.toArray(),
				kind: volumeKind(volume),
				volumeValue: volume.getVolume?.()
			})),
			polygons: scene.polygonClipVolumes.map((volume) => ({
				uuid: volume.uuid,
				name: volume.name,
				initialized: volume.initialized,
				markers: volume.markers.map((marker) => marker.position.toArray()),
				viewMatrix: volume.viewMatrix.elements.slice(),
				projMatrix: volume.projMatrix.elements.slice()
			})),
			profiles: scene.profiles.map((entry) => ({
				uuid: entry.uuid,
				name: entry.name,
				points: entry.points.map((point) => point.toArray())
			})),
			annotations: scene.annotations.children.map((entry) => ({
				uuid: entry.uuid,
				title: entry.title.toString(),
				position: entry.position.toArray()
			})),
			clipState: api.clipState(),
			clipTask: viewer.getClipTask(),
			clipMethod: viewer.getClipMethod(),
			saved,
			createdDiagnostics: {
				clipEffect: api.diff('created-clipped', 'created-unclipped'),
				savedClipTask: saved.settings?.clipTask,
				sameModule
			}
		};
	}, distUrl);

	expect(created.shape).toEqual({ count: 3, boxes: 2, spheres: 1, polygons: 1, profiles: 1, annotations: 1 });
	expect(created.pointclouds).toEqual(['lion']);
	expect(created.createdDiagnostics?.sameModule).toBe(true);
	const savedSphere = created.saved.volumes?.find((volume) => volume.name === 'roundtrip-sphere');
	expect(savedSphere?.type).toBe('SphereVolume');
	const sphereRadius = savedSphere?.scale?.[0] ?? 0;
	expect(sphereRadius).toBeGreaterThan(0);
	const sphereVolume = (4 / 3) * Math.PI * sphereRadius ** 3;
	expect(created.clipTask).toBe(2);
	expect(created.clipMethod).toBe(1);
	expect(created.createdDiagnostics?.clipEffect, JSON.stringify(created.createdDiagnostics)).toBeGreaterThan(1000);
	expect(created.saved.settings?.clipTask).toBe(2);
	expect(created.saved.settings?.clipMethod).toBe(1);
	expect(created.saved.polygonClipVolumes).toHaveLength(1);

	// Destroy every clip object and the cloud, then load the saved project for real.
	const destroyed = await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as RoundTripViewer;
		viewer.scene.removeAllClipVolumes();
		for (const volume of [...viewer.scene.volumes]) viewer.scene.removeVolume(volume);
		viewer.scene.removeAllPointClouds();
		viewer.setClipTask(0);
		viewer.setClipMethod(0);
		return {
			volumes: viewer.scene.volumes.length,
			polygons: viewer.scene.polygonClipVolumes.length,
			clouds: viewer.scene.pointclouds.length
		};
	});
	expect(destroyed).toEqual({ volumes: 0, polygons: 0, clouds: 0 });

	const projectJson = JSON.stringify(created.saved);
	await page.evaluate(async (json) => {
		const viewer = window.__potreeUi!.viewer as unknown as RoundTripViewer;
		const url = 'data:application/json;charset=utf-8,' + encodeURIComponent(json);
		await viewer.loadProject(url);
	}, projectJson);

	await page.waitForFunction(() => {
		const viewer = window.__potreeUi?.viewer as unknown as RoundTripViewer | undefined;
		const scene = viewer?.scene;
		return Boolean(
			scene &&
			scene.pointclouds.length === 1 &&
			scene.volumes.length === 3 &&
			scene.polygonClipVolumes.length === 1
		);
	}, null, { timeout: 60_000 });
	await expect
		.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading, { timeout: 60_000 })
		.toBe(0);
	await expect
		.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).visibleNodes, { timeout: 60_000 })
		.toBeGreaterThan(0);
	await page.waitForTimeout(800);

	const loaded = await page.evaluate(async (bundleUrl): Promise<ProjectSnapshot> => {
		// Same bundle instance the viewer uses; class names are minified there.
		const pkg = (await import(/* @vite-ignore */ bundleUrl)) as {
			BoxVolume: new () => SaveableVolume;
			SphereVolume: new () => SaveableVolume;
		};
		const api = window.__potreeUi!;
		const viewer = api.viewer as unknown as RoundTripViewer;
		const volumeKind = (volume: unknown): string => {
			if (volume instanceof pkg.SphereVolume) return 'SphereVolume';
			if (volume instanceof pkg.BoxVolume) return 'BoxVolume';
			return 'other';
		};
		const scene = viewer.scene;
		viewer.update(0, performance.now());
		api.capture('after-load');
		return {
			shape: {
				count: scene.volumes.length,
				boxes: scene.volumes.filter((volume) => volume instanceof pkg.BoxVolume && volume.clip).length,
				spheres: scene.volumes.filter((volume) => volume instanceof pkg.SphereVolume).length,
				polygons: scene.polygonClipVolumes.length,
				profiles: scene.profiles.length,
				annotations: scene.annotations.children.length
			},
			pointclouds: scene.pointclouds.map((cloud) => cloud.name),
			volumes: scene.volumes.map((volume) => ({
				uuid: volume.uuid,
				name: volume.name,
				clip: volume.clip,
				visible: volume.visible,
				position: volume.position.toArray(),
				rotation: volume.rotation.toArray().slice(0, 3),
				scale: volume.scale.toArray(),
				kind: volumeKind(volume),
				volumeValue: volume.getVolume?.()
			})),
			polygons: scene.polygonClipVolumes.map((volume) => ({
				uuid: volume.uuid,
				name: volume.name,
				initialized: volume.initialized,
				markers: volume.markers.map((marker) => marker.position.toArray()),
				viewMatrix: volume.viewMatrix.elements.slice(),
				projMatrix: volume.projMatrix.elements.slice()
			})),
			profiles: scene.profiles.map((entry) => ({
				uuid: entry.uuid,
				name: entry.name,
				points: entry.points.map((point) => point.toArray())
			})),
			annotations: scene.annotations.children.map((entry) => ({
				uuid: entry.uuid,
				title: entry.title.toString(),
				position: entry.position.toArray()
			})),
			clipState: api.clipState(),
			clipTask: viewer.getClipTask(),
			clipMethod: viewer.getClipMethod(),
			saved: {}
		};
	}, distUrl);

	expect(loaded.shape).toEqual(created.shape);
	expect(loaded.clipTask).toBe(2);
	expect(loaded.clipMethod).toBe(1);
	expect(loaded.clipState).toEqual(created.clipState);
	expect(loaded.pointclouds).toEqual(created.pointclouds);
	expect(loaded.profiles).toEqual(created.profiles);
	expect(loaded.annotations).toEqual(created.annotations);

	for (const expectedVolume of created.volumes) {
		const actual = loaded.volumes.find((volume) => volume.uuid === expectedVolume.uuid);
		expect(actual, `volume ${expectedVolume.name}`).toBeDefined();
		expect(actual!.name).toBe(expectedVolume.name);
		expect(actual!.kind).toBe(expectedVolume.kind);
		expect(actual!.clip).toBe(expectedVolume.clip);
		expect(actual!.visible).toBe(expectedVolume.visible);
		expect(actual!.position).toEqual(expectedVolume.position);
		expect(actual!.rotation).toEqual(expectedVolume.rotation);
		expect(actual!.scale).toEqual(expectedVolume.scale);
	}

	const createdSphere = created.volumes.find((volume) => volume.name === 'roundtrip-sphere');
	const loadedSphere = loaded.volumes.find((volume) => volume.name === 'roundtrip-sphere');
	expect(createdSphere?.kind).toBe('SphereVolume');
	expect(loadedSphere?.kind).toBe('SphereVolume');
	expect(loadedSphere?.scale).toEqual(savedSphere?.scale);
	expect(loadedSphere?.volumeValue).toBeCloseTo(sphereVolume, 12);
	expect(loadedSphere?.volumeValue).toBeCloseTo(createdSphere?.volumeValue ?? -1, 12);

	const expectedPolygon = created.polygons[0];
	const actualPolygon = loaded.polygons[0];
	expect(actualPolygon.uuid).toBe(expectedPolygon.uuid);
	expect(actualPolygon.name).toBe(expectedPolygon.name);
	expect(actualPolygon.initialized).toBe(true);
	expect(actualPolygon.markers).toEqual(expectedPolygon.markers);
	// JSON turns -0 into 0; compare numerically.
	expectNumbers(actualPolygon.viewMatrix, expectedPolygon.viewMatrix);
	expectNumbers(actualPolygon.projMatrix, expectedPolygon.projMatrix);

	const clipState = await page.evaluate(() => window.__potreeUi!.clipState());
	expect(clipState.polygons).toBe(1);
	expect(clipState.boxes).toBeGreaterThanOrEqual(2);
	expect(clipState.task).toBe(2);
	expect(clipState.method).toBe(1);

	// Post-load clipping effect: the loaded volumes must change the rendered result,
	// and restoring the same clip task must reproduce the post-load frame exactly.
	const effect = await page.evaluate(() => {
		const api = window.__potreeUi!;
		const viewer = api.viewer as unknown as RoundTripViewer;
		viewer.setClipTask(0);
		viewer.update(0, performance.now());
		api.capture('after-none');
		viewer.setClipTask(2);
		viewer.update(0, performance.now());
		api.capture('after-restore');
		return {
			clippingChangesPixels: api.diff('after-load', 'after-none'),
			sameTaskReproduces: api.diff('after-load', 'after-restore'),
			beforeSaveMatchesLoad: api.diff('before-save', 'after-load'),
			beforeSaveBright: api.regionBright('before-save', { x0: 0, y0: 0, x1: 1, y1: 1 }),
			afterLoadBright: api.regionBright('after-load', { x0: 0, y0: 0, x1: 1, y1: 1 }),
			afterNoneBright: api.regionBright('after-none', { x0: 0, y0: 0, x1: 1, y1: 1 })
		};
	});
	expect(effect.clippingChangesPixels, JSON.stringify(effect)).toBeGreaterThan(1000);
	expect(effect.sameTaskReproduces).toBeLessThan(500);
	expect(effect.beforeSaveMatchesLoad).toBeLessThan(5000);

	// A different clip mode is project state, not a hard-coded default: save it,
	// destroy the scene and load it again, then confirm it still clips.
	const alternateSaved = await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as RoundTripViewer;
		viewer.setClipTask(3); // SHOW_OUTSIDE
		viewer.setClipMethod(0); // INSIDE_ANY
		viewer.update(0, performance.now());
		return viewer.saveProject();
	});
	expect(alternateSaved.settings?.clipTask).toBe(3);
	expect(alternateSaved.settings?.clipMethod).toBe(0);
	expect(alternateSaved.volumes?.find((volume) => volume.name === 'roundtrip-sphere')?.type).toBe('SphereVolume');

	const alternateDestroyed = await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as RoundTripViewer;
		viewer.scene.removeAllClipVolumes();
		for (const volume of [...viewer.scene.volumes]) viewer.scene.removeVolume(volume);
		viewer.scene.removeAllPointClouds();
		return {
			volumes: viewer.scene.volumes.length,
			polygons: viewer.scene.polygonClipVolumes.length,
			clouds: viewer.scene.pointclouds.length
		};
	});
	expect(alternateDestroyed).toEqual({ volumes: 0, polygons: 0, clouds: 0 });

	await page.evaluate(async (json) => {
		const viewer = window.__potreeUi!.viewer as unknown as RoundTripViewer;
		await viewer.loadProject('data:application/json;charset=utf-8,' + encodeURIComponent(json));
	}, JSON.stringify(alternateSaved));

	await page.waitForFunction(() => {
		const viewer = window.__potreeUi?.viewer as unknown as RoundTripViewer | undefined;
		const scene = viewer?.scene;
		return Boolean(scene && scene.pointclouds.length === 1 && scene.volumes.length === 3 && scene.polygonClipVolumes.length === 1);
	}, null, { timeout: 60_000 });
	await expect
		.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading, { timeout: 60_000 })
		.toBe(0);
	await page.waitForTimeout(800);

	const alternateLoaded = await page.evaluate(() => {
		const api = window.__potreeUi!;
		const viewer = api.viewer as unknown as RoundTripViewer;
		viewer.update(0, performance.now());
		api.capture('alternate-clipped');
		const task = viewer.getClipTask();
		const method = viewer.getClipMethod();
		viewer.setClipTask(0);
		viewer.update(0, performance.now());
		api.capture('alternate-none');
		return {
			task,
			method,
			clipState: api.clipState(),
			clipEffect: api.diff('alternate-clipped', 'alternate-none')
		};
	});
	expect(alternateLoaded.task).toBe(3);
	expect(alternateLoaded.method).toBe(0);
	expect(alternateLoaded.clipState.polygons).toBe(1);
	expect(alternateLoaded.clipState.boxes).toBeGreaterThanOrEqual(2);
	expect(alternateLoaded.clipEffect).toBeGreaterThan(1000);

	expect(pageErrors, pageErrors.join('\n')).toEqual([]);
});
