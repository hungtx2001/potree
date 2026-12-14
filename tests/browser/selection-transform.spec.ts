import { test, expect, type Page } from '@playwright/test';

interface ProbeScene {
	volumes?: ProbeVolume[];
	measurements?: unknown[];
	profiles?: unknown[];
	polygonClipVolumes?: ProbePolygon[];
}

interface ProbeVec3 {
	x: number;
	y: number;
	z: number;
	clone(): ProbeVec3;
	set(x: number, y: number, z: number): ProbeVec3;
	project(camera: unknown): ProbeVec3;
	applyMatrix4(matrix: unknown): ProbeVec3;
}

interface ProbeHandleNode extends ProbeVec3 {
	position: ProbeVec3;
	getWorldPosition(target: ProbeVec3): ProbeVec3;
	updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void;
}

interface ProbeHandle {
	node: ProbeHandleNode;
	translateNode?: { localToWorld(target: ProbeVec3): ProbeVec3 };
}

interface ProbeVolume {
	name?: string;
	selected?: boolean;
	visible?: boolean;
	scale: { x: number; y: number; z: number };
	position: ProbeVec3;
	rotation?: { x: number; y: number; z: number };
	parent?: { children: Array<{ name?: string }> } | null;
	getVolume?: () => number;
	boundingBox?: { getSize(target: ProbeVec3): ProbeVec3 };
	matrixWorld?: unknown;
	updateMatrixWorld?: (force: boolean) => void;
}

interface ProbePolygon {
	selected?: boolean;
	outline?: { visible?: boolean } | null;
	parent?: unknown;
}

interface ProbeViewer {
	renderer: { domElement: HTMLCanvasElement };
	scene: ProbeScene & { getActiveCamera(): unknown };
	inputHandler: { selection: unknown[]; drag?: { object?: unknown } | null };
	transformationTool: {
		enabled: boolean;
		mode: string;
		selection: unknown[];
		scene: { visible: boolean; position: ProbeVec3 };
		handles: Record<string, ProbeHandle>;
	};
}

async function waitLoaded(page: Page): Promise<void> {
	await page.waitForFunction(() => window.__potreeUi?.ready === true && window.__potreeUi?.loaded === true);
	const stats = await page.evaluate(() => window.__potreeUi!.cloudStats());
	if (stats.loading > 0) {
		await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading, { timeout: 30_000 }).toBe(0);
	}
	await page.waitForTimeout(500);
}

async function openGroup(page: Page, name: string) {
	const group = page.getByRole('button', { name, exact: true });
	if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
	const sub = page.getByRole('toolbar', { name: `${name} tools` });
	await expect(sub).toBeVisible();
	return sub;
}

async function canvasRect(page: Page) {
	const box = await page.evaluate(() => window.__potreeUi!.canvasRect());
	expect(box).not.toBeNull();
	return box!;
}

async function volumeScreenCenter(page: Page, name: string) {
	return page.evaluate((volumeName) => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const volume = viewer?.scene.volumes?.find((candidate) => candidate.name === volumeName);
		const camera = viewer?.scene.getActiveCamera();
		if (!viewer || !volume || !camera) return null;
		const projected = volume.position.clone().project(camera);
		const canvas = viewer.renderer.domElement.getBoundingClientRect();
		return {
			x: canvas.x + (projected.x + 1) * 0.5 * canvas.width,
			y: canvas.y + (1 - projected.y) * 0.5 * canvas.height,
		};
	}, name);
}

async function oppositeFacePoint(page: Page, name: string) {
	return page.evaluate((volumeName) => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const volume = viewer?.scene.volumes?.find((candidate) => candidate.name === volumeName);
		if (!volume) return null;
		volume.updateMatrixWorld?.(true);
		const extent = volume.boundingBox!.getSize(volume.position.clone()).x / 2;
		const point = volume.position.clone().set(-extent, 0, 0);
		const face = point.applyMatrix4(volume.matrixWorld);
		return { x: face.x, y: face.y, z: face.z };
	}, name);
}

async function selectionState(page: Page) {
	return page.evaluate(() => {
		// Harness exposes the concrete Viewer; the shared UI test API narrows it.
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const volume = viewer?.scene.volumes?.find((candidate) => candidate.name === 'Box Volume');
		return {
			selection: viewer?.inputHandler.selection.length ?? 0,
			selected: Boolean(volume?.selected),
			outline: Boolean(volume?.parent?.children.some((child) => child.name === 'selection_outline')),
			gizmoVisible: Boolean(viewer?.transformationTool?.scene.visible),
			gizmoSelection: viewer?.transformationTool?.selection.length ?? 0,
			gizmoMode: viewer?.transformationTool?.mode ?? null,
		};
	});
}

async function polygonState(page: Page) {
	return page.evaluate(() => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const polygon = viewer?.scene.polygonClipVolumes?.[0];
		return {
			count: viewer?.scene.polygonClipVolumes?.length ?? 0,
			selected: Boolean(polygon?.selected),
			outline: Boolean(polygon?.outline?.visible),
			parented: Boolean(polygon?.parent),
			selection: viewer?.inputHandler.selection.length ?? 0,
		};
	});
}

async function volumeState(page: Page, name: string) {
	return page.evaluate((volumeName) => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const volume = viewer?.scene.volumes?.find((candidate) => candidate.name === volumeName);
		return volume
			? {
				position: { ...volume.position },
				scale: { ...volume.scale },
				rotation: volume.rotation
					? { x: volume.rotation.x, y: volume.rotation.y, z: volume.rotation.z }
					: { x: 0, y: 0, z: 0 },
			}
			: null;
	}, name);
}

/** Screen point of a gizmo handle plus the outward direction from the gizmo centre. */
async function handleScreenPoint(page: Page, handleName: string) {
	return page.evaluate((name) => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const handle = viewer?.transformationTool.handles[name];
		const node = handle?.node;
		const camera = viewer?.scene.getActiveCamera();
		if (!viewer || !node || !camera) return null;
		let world: ProbeVec3;
		if (name.startsWith('rotation.') && handle?.translateNode) {
			// Rotation handles are rings around the gizmo centre; the node origin is
			// the ring's hole, so pick a point on the ring itself.
			node.updateWorldMatrix(true, true);
			world = handle.translateNode.localToWorld(viewer.transformationTool.scene.position.clone().set(1, 0, 0));
		} else {
			world = node.getWorldPosition(node.position.clone());
		}
		const projected = world.clone().project(camera);
		const center = viewer.transformationTool.scene.position
			? world.clone().set(
				viewer.transformationTool.scene.position.x,
				viewer.transformationTool.scene.position.y,
				viewer.transformationTool.scene.position.z
			).project(camera)
			: { x: 0, y: 0 };
		const canvas = viewer.renderer.domElement.getBoundingClientRect();
		const x = canvas.x + (projected.x + 1) * 0.5 * canvas.width;
		const y = canvas.y + (1 - projected.y) * 0.5 * canvas.height;
		const dx = projected.x - center.x;
		const dy = projected.y - center.y;
		const length = Math.hypot(dx, dy) || 1;
		return { x, y, dirX: dx / length, dirY: -dy / length };
	}, handleName);
}

type HandlePoint = { x: number; y: number; dirX: number; dirY: number };

async function activeHandleName(page: Page): Promise<string | null> {
	return page.evaluate(() => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const tool = viewer?.transformationTool as unknown as { activeHandle?: { name?: string } | null };
		return tool?.activeHandle?.name ?? null;
	});
}

async function dragPoint(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
	await page.mouse.move(x, y);
	await page.waitForTimeout(120);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy, { steps: 8 });
	await page.mouse.up();
	await page.waitForTimeout(120);
}

async function insertBoxVolume(page: Page): Promise<{ x: number; y: number }> {
	const box = await canvasRect(page);
	const x = box.x + box.width * 0.5;
	const y = box.y + box.height * 0.45;
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Volume measurement', exact: true }).click();
	await page.mouse.click(x, y);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(1);
	return { x, y };
}

test('click selects a volume, drag does not, Delete removes it and clears selection', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const point = await insertBoxVolume(page);

	// The click that completed insertion must not select.
	expect(await selectionState(page)).toMatchObject({ selection: 0, selected: false });

	// An orbit-style drag over the volume must end without selecting.
	await page.mouse.move(point.x, point.y);
	await page.mouse.down();
	await page.mouse.move(point.x + 70, point.y + 30, { steps: 6 });
	await page.mouse.up();
	await page.waitForTimeout(100);
	expect((await selectionState(page)).selection).toBe(0);

	// A plain click selects it and shows the outline.
	await page.mouse.click(point.x, point.y);
	await expect.poll(async () => (await selectionState(page)).selection).toBe(1);
	const selected = await selectionState(page);
	expect(selected.selected).toBe(true);
	expect(selected.outline).toBe(true);

	// Delete removes the object from the scene and resets selection/gizmo.
	await page.keyboard.press('Delete');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);
	const after = await selectionState(page);
	expect(after.selection).toBe(0);
	expect(after.gizmoSelection).toBe(0);
	expect(after.gizmoVisible).toBe(false);

	// Clicking empty canvas after a selection also deselects.
	await insertBoxVolume(page);
	await page.mouse.click(point.x, point.y);
	await expect.poll(async () => (await selectionState(page)).selection).toBe(1);
	await page.mouse.click(point.x + 200, point.y + 160);
	await expect.poll(async () => (await selectionState(page)).selection).toBe(0);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('translate gizmo is reachable from the toolbar and moves the selected volume', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const point = await insertBoxVolume(page);
	await page.mouse.click(point.x, point.y);
	await expect.poll(async () => (await selectionState(page)).selection).toBe(1);

	const before = await page.evaluate(() => window.__potreeUi!.volumeTransform('Box Volume'));
	expect(before).not.toBeNull();

	await openGroup(page, 'Transform');
	await page.getByRole('button', { name: 'Translate selection', exact: true }).click();
	await expect.poll(async () => (await selectionState(page)).gizmoVisible).toBe(true);
	await expect(page.getByRole('button', { name: 'Translate selection', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await page.waitForTimeout(250);

	const handle = await page.evaluate(() => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const node = viewer?.transformationTool.handles['translation.x']?.node;
		const camera = viewer?.scene.getActiveCamera();
		if (!viewer || !node || !camera) return null;
		const world = node.getWorldPosition(node.position.clone());
		const projected = world.clone().project(camera);
		const canvas = viewer.renderer.domElement.getBoundingClientRect();
		return {
			x: canvas.x + (projected.x + 1) * 0.5 * canvas.width,
			y: canvas.y + (1 - projected.y) * 0.5 * canvas.height,
		};
	});
	expect(handle).not.toBeNull();

	const startX = handle!.x;
	const startY = handle!.y;
	await page.mouse.move(startX, startY);
	await page.waitForTimeout(150);
	await page.mouse.down();
	await page.mouse.move(startX + 60, startY, { steps: 8 });
	await page.mouse.up();
	await page.waitForTimeout(150);

	const after = await page.evaluate(() => window.__potreeUi!.volumeTransform('Box Volume'));
	expect(after).not.toBeNull();
	const moved = Math.abs(after!.position.x - before!.position.x)
		+ Math.abs(after!.position.y - before!.position.y)
		+ Math.abs(after!.position.z - before!.position.z);
	expect(moved).toBeGreaterThan(0);

	// Cancel: Escape closes the gizmo without touching the volume.
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await selectionState(page)).gizmoVisible).toBe(false);
	expect((await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(1);

	// Re-activate, then Delete clears the gizmo references with the object.
	await openGroup(page, 'Transform');
	await page.getByRole('button', { name: 'Translate selection', exact: true }).click();
	await expect.poll(async () => (await selectionState(page)).gizmoVisible).toBe(true);
	await page.keyboard.press('Delete');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);
	const cleared = await selectionState(page);
	expect(cleared.gizmoVisible).toBe(false);
	expect(cleared.gizmoSelection).toBe(0);
	expect(cleared.selection).toBe(0);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('rotate and scale gizmo modes change the selected volume', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const point = await insertBoxVolume(page);
	await page.mouse.click(point.x, point.y);
	await expect.poll(async () => (await selectionState(page)).selection).toBe(1);

	// Rotate mode: drag perpendicular to the handle radius.
	const beforeRotate = await volumeState(page, 'Box Volume');
	await openGroup(page, 'Transform');
	await page.getByRole('button', { name: 'Rotate selection', exact: true }).click();
	await expect.poll(async () => (await selectionState(page)).gizmoMode).toBe('rotate');
	await expect.poll(async () => (await selectionState(page)).gizmoVisible).toBe(true);
	await expect(page.getByRole('button', { name: 'Rotate selection', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await page.waitForTimeout(250);

	// Hover determines the active ring; try each axis until one is picked so the
	// drag is not lost when the first ring is occluded or edge-on.
	let rotateHandle: HandlePoint | null = null;
	for (const name of ['rotation.x', 'rotation.y', 'rotation.z']) {
		const candidate = await handleScreenPoint(page, name);
		if (!candidate) continue;
		await page.mouse.move(candidate.x, candidate.y);
		await page.waitForTimeout(180);
		const active = await activeHandleName(page);
		if (active?.startsWith('rotation.')) {
			rotateHandle = candidate;
			break;
		}
	}
	if (!rotateHandle) {
		rotateHandle = (await handleScreenPoint(page, 'rotation.x')) as HandlePoint | null;
		await page.evaluate(() => {
			const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
			const tool = viewer?.transformationTool as unknown as {
				handles: Record<string, unknown>;
				setActiveHandle(handle: unknown): void;
			};
			tool.setActiveHandle(tool.handles['rotation.x']);
		});
	}
	expect(rotateHandle).not.toBeNull();
	await dragPoint(page, rotateHandle!.x, rotateHandle!.y, -rotateHandle!.dirY * 90, rotateHandle!.dirX * 90);

	await expect.poll(async () => {
		const after = await volumeState(page, 'Box Volume');
		if (!after || !beforeRotate) return 0;
		return Math.abs(after.rotation.x - beforeRotate.rotation.x)
			+ Math.abs(after.rotation.y - beforeRotate.rotation.y)
			+ Math.abs(after.rotation.z - beforeRotate.rotation.z);
	}).toBeGreaterThan(1e-3);

	// Scale mode: drag outward along the handle's screen direction.
	const beforeScale = await volumeState(page, 'Box Volume');
	const boxOppositeBefore = await oppositeFacePoint(page, 'Box Volume');
	await openGroup(page, 'Transform');
	await page.getByRole('button', { name: 'Scale selection', exact: true }).click();
	await expect.poll(async () => (await selectionState(page)).gizmoMode).toBe('scale');
	await page.waitForTimeout(250);

	// The rotated box can put one x handle behind the volume; use whichever x
	// handle actually becomes active under the pointer.
	let scaleHandle: HandlePoint | null = null;
	for (const name of ['scale.x+', 'scale.x-']) {
		const candidate = await handleScreenPoint(page, name);
		if (!candidate) continue;
		await page.mouse.move(candidate.x, candidate.y);
		await page.waitForTimeout(180);
		const active = await activeHandleName(page);
		if (active?.startsWith('scale.')) {
			scaleHandle = candidate;
			break;
		}
	}
	if (!scaleHandle) {
		scaleHandle = (await handleScreenPoint(page, 'scale.x+')) as HandlePoint | null;
		if (scaleHandle) {
			await page.evaluate(() => {
				const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
				const tool = viewer?.transformationTool as unknown as {
					handles: Record<string, unknown>;
					setActiveHandle(handle: unknown): void;
				};
				tool.setActiveHandle(tool.handles['scale.x+']);
			});
		}
	}
	expect(scaleHandle).not.toBeNull();
	await dragPoint(page, scaleHandle!.x, scaleHandle!.y, scaleHandle!.dirX * 80, scaleHandle!.dirY * 80);

	await expect.poll(async () => {
		const after = await volumeState(page, 'Box Volume');
		if (!after || !beforeScale) return 0;
		return Math.abs(after.scale.x - beforeScale.scale.x)
			+ Math.abs(after.scale.y - beforeScale.scale.y)
			+ Math.abs(after.scale.z - beforeScale.scale.z);
	}).toBeGreaterThan(1e-3);

	const boxOppositeAfter = await oppositeFacePoint(page, 'Box Volume');
	expect(boxOppositeBefore).not.toBeNull();
	expect(boxOppositeAfter).not.toBeNull();
	const boxOppositeDrift = Math.hypot(
		boxOppositeAfter!.x - boxOppositeBefore!.x,
		boxOppositeAfter!.y - boxOppositeBefore!.y,
		boxOppositeAfter!.z - boxOppositeBefore!.z,
	);
	expect(boxOppositeDrift).toBeLessThan(0.01);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('scale drag keeps the opposite sphere face fixed for larger and smaller spheres', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	await page.evaluate(() => window.__potreeUi!.addPresetSphere(2));
	const center = await volumeScreenCenter(page, 'Preset sphere');
	expect(center).not.toBeNull();
	await page.mouse.click(center!.x, center!.y);
	await expect.poll(async () => (await selectionState(page)).selection).toBe(1);

	for (const radius of [2, 0.5]) {
		if (radius !== 2) {
			// Re-arm the gizmo so its bounds match the new object scale.
			await page.evaluate((scale) => {
				const viewer = window.__potreeUi!.viewer as unknown as ProbeViewer;
				const volume = viewer.scene.volumes!.find((candidate) => candidate.name === 'Preset sphere')!;
				volume.scale.x = scale;
				volume.scale.y = scale;
				volume.scale.z = scale;
			}, radius);
			await page.keyboard.press('Escape');
			await expect.poll(async () => (await selectionState(page)).gizmoVisible).toBe(false);
		}

		await openGroup(page, 'Transform');
		await page.getByRole('button', { name: 'Scale selection', exact: true }).click();
		await expect.poll(async () => (await selectionState(page)).gizmoMode).toBe('scale');
		await page.waitForTimeout(250);

		const beforeScale = await volumeState(page, 'Preset sphere');
		const oppositeBefore = await oppositeFacePoint(page, 'Preset sphere');
		const handle = await handleScreenPoint(page, 'scale.x+');
		expect(handle).not.toBeNull();
		await dragPoint(page, handle!.x, handle!.y, handle!.dirX * 70, handle!.dirY * 70);

		await expect.poll(async () => {
			const after = await volumeState(page, 'Preset sphere');
			if (!after || !beforeScale) return 0;
			return Math.abs(after.scale.x - beforeScale.scale.x);
		}).toBeGreaterThan(1e-3);

		const oppositeAfter = await oppositeFacePoint(page, 'Preset sphere');
		expect(oppositeBefore).not.toBeNull();
		expect(oppositeAfter).not.toBeNull();
		const drift = Math.hypot(
			oppositeAfter!.x - oppositeBefore!.x,
			oppositeAfter!.y - oppositeBefore!.y,
			oppositeAfter!.z - oppositeBefore!.z,
		);
		expect(drift, `sphere radius ${radius} opposite-face drift`).toBeLessThan(0.01);
	}

	expect(errors, errors.join('\n')).toEqual([]);
});

test('scene swap A -> B -> A keeps only the active scene overlays', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	await page.evaluate(() => {
		const ui = window.__potreeUi!;
		ui.addPresetVolume();
		ui.addPresetMeasurement();
		ui.createAltScene();
	});

	const result = await page.evaluate(() => {
		const ui = window.__potreeUi!;
		const viewer = ui.viewer as unknown as {
			scene: ProbeScene;
			setScene(scene: unknown): void;
			volumeTool: { scene: { children: Array<{ name?: string }> } };
			measuringTool: { scene: { children: Array<{ name?: string }> } };
		};
		const alt = ui.altScene;
		if (!alt) return null;
		const names = (children: Array<{ name?: string }>) =>
			children.map((child) => child.name).filter((name): name is string => Boolean(name));

		const active = viewer.scene;
		const beforeVolumes = names(viewer.volumeTool.scene.children);
		const beforeMeasurements = names(viewer.measuringTool.scene.children);

		viewer.setScene(alt);
		const bVolumes = names(viewer.volumeTool.scene.children);
		const bMeasurements = names(viewer.measuringTool.scene.children);

		viewer.setScene(active);
		const aVolumes = names(viewer.volumeTool.scene.children);
		const aMeasurements = names(viewer.measuringTool.scene.children);
		const aVolume = active.volumes?.[0] as { getVolume?: () => number; parent?: unknown } | undefined;
		const aMeasure = active.measurements?.[0] as { parent?: unknown } | undefined;

		ui.addPresetVolume();
		const afterAdd = names(viewer.volumeTool.scene.children);

		return {
			beforeVolumes,
			beforeMeasurements,
			bVolumes,
			bMeasurements,
			aVolumes,
			aMeasurements,
			afterAdd,
			volumeUsage: aVolume?.getVolume?.() ?? null,
			measurementParent: aMeasure?.parent === viewer.measuringTool.scene,
		};
	});

	expect(result).not.toBeNull();
	expect(result!.beforeVolumes).toContain('Preset volume');
	expect(result!.beforeMeasurements).toContain('Preset measure');
	expect(result!.bVolumes).toContain('B volume');
	expect(result!.bMeasurements).toContain('B measure');
	expect(result!.aVolumes).toContain('Preset volume');
	expect(result!.aMeasurements).toContain('Preset measure');
	expect(result!.aVolumes).not.toContain('B volume');
	expect(result!.aMeasurements).not.toContain('B measure');
	expect(result!.afterAdd).toEqual(['Preset volume', 'Preset volume']);
	expect(result!.volumeUsage).not.toBeNull();
	expect(result!.measurementParent).toBe(true);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('polygon clip is selectable and deletable from the canvas', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const canvas = await canvasRect(page);
	const x = (fraction: number) => canvas.x + canvas.width * fraction;
	const y = (fraction: number) => canvas.y + canvas.height * fraction;

	await openGroup(page, 'Clipping');
	await page.getByRole('button', { name: 'Polygon clip', exact: true }).click();
	for (const [fx, fy] of [[0.4, 0.4], [0.6, 0.42], [0.55, 0.62]]) {
		await page.mouse.move(x(fx), y(fy));
		await page.mouse.click(x(fx), y(fy));
		// Marker drag handoff happens in a macrotask after the click; let it run
		// before the next point moves the previous marker.
		await page.waitForTimeout(50);
	}
	await page.mouse.click(x(0.55), y(0.62), { button: 'right' });
	await page.waitForTimeout(250);
	await expect.poll(async () => (await polygonState(page)).count).toBe(1);

	// Click inside the screen-space polygon: the ray is tested against the
	// insertion camera's NDC polygon, not against the NDC marker positions.
	await page.mouse.click(x(0.5), y(0.5));
	await expect.poll(async () => (await polygonState(page)).selection).toBe(1);
	const selected = await polygonState(page);
	expect(selected.selected).toBe(true);
	expect(selected.outline).toBe(true);

	await page.keyboard.press('Delete');
	await expect.poll(async () => (await polygonState(page)).count).toBe(0);
	const after = await polygonState(page);
	expect(after.selection).toBe(0);
	expect(after.parented).toBe(false);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('transform tool rejects measurement and profile selections', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const canvas = await canvasRect(page);
	const x = (fraction: number) => canvas.x + canvas.width * fraction;
	const y = (fraction: number) => canvas.y + canvas.height * fraction;
	const transformSnapshot = (kind: 'measurement' | 'profile') => page.evaluate((target) => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const list = (target === 'measurement' ? viewer?.scene.measurements : viewer?.scene.profiles) as
			| Array<{ position: ProbeVec3; rotation: ProbeVec3; scale: ProbeVec3 }>
			| undefined;
		const object = list?.[0];
		return object
			? {
				position: { x: object.position.x, y: object.position.y, z: object.position.z },
				rotation: { x: object.rotation.x, y: object.rotation.y, z: object.rotation.z },
				scale: { x: object.scale.x, y: object.scale.y, z: object.scale.z },
			}
			: null;
	}, kind);
	const toolState = () => page.evaluate(() => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		return {
			enabled: Boolean(viewer?.transformationTool.enabled),
			selection: viewer?.transformationTool.selection.length ?? 0,
			gizmoVisible: Boolean(viewer?.transformationTool.scene.visible),
			canvasSelection: viewer?.inputHandler.selection.length ?? 0,
		};
	});

	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Point coordinates', exact: true }).click();
	await page.mouse.click(x(0.45), y(0.5));
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements).toBe(1);

	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Height profile', exact: true }).click();
	await page.mouse.click(x(0.4), y(0.55));
	await page.mouse.click(x(0.55), y(0.57));
	await page.mouse.click(x(0.55), y(0.57), { button: 'right' });
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).profiles).toBe(1);

	await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as { inputHandler: { deselectAll(): void } };
		viewer.inputHandler.deselectAll();
	});
	await page.mouse.click(x(0.45), y(0.5));
	await expect.poll(async () => (await toolState()).canvasSelection).toBe(1);
	const measurementBefore = await transformSnapshot('measurement');

	await openGroup(page, 'Transform');
	await page.getByRole('button', { name: 'Translate selection', exact: true }).click();
	await expect.poll(async () => (await toolState()).enabled).toBe(false);
	expect(await toolState()).toEqual({ enabled: false, selection: 0, gizmoVisible: false, canvasSelection: 1 });
	await expect(page.getByRole('button', { name: 'Translate selection', exact: true })).toHaveAttribute('aria-pressed', 'false');
	expect(await transformSnapshot('measurement')).toEqual(measurementBefore);

	await page.mouse.click(x(0.4), y(0.55));
	await expect.poll(async () => (await toolState()).canvasSelection).toBe(1);
	const profileBefore = await transformSnapshot('profile');

	await openGroup(page, 'Transform');
	await page.getByRole('button', { name: 'Rotate selection', exact: true }).click();
	await expect.poll(async () => (await toolState()).enabled).toBe(false);
	expect(await toolState()).toEqual({ enabled: false, selection: 0, gizmoVisible: false, canvasSelection: 1 });
	await expect(page.getByRole('button', { name: 'Rotate selection', exact: true })).toHaveAttribute('aria-pressed', 'false');
	expect(await transformSnapshot('profile')).toEqual(profileBefore);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('measurement and profile markers select their parent and Delete removes only it', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const canvas = await canvasRect(page);
	const x = (fraction: number) => canvas.x + canvas.width * fraction;
	const y = (fraction: number) => canvas.y + canvas.height * fraction;
	const markerState = (kind: 'measurement' | 'profile') => page.evaluate((target) => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const list = (target === 'measurement' ? viewer?.scene.measurements : viewer?.scene.profiles) as
			| Array<{ selected?: boolean; parent?: { children: Array<{ name?: string }> } | null }>
			| undefined;
		const object = list?.[0];
		return {
			count: list?.length ?? 0,
			selected: Boolean(object?.selected),
			outline: Boolean(object?.parent?.children.some((child) => child.name === 'selection_outline')),
			selection: viewer?.inputHandler.selection.length ?? 0,
		};
	}, kind);

	// Point measurement: its raycast hits marker spheres, selection must resolve
	// the ancestor Measure object.
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Point coordinates', exact: true }).click();
	await page.mouse.click(x(0.45), y(0.5));
	await expect.poll(async () => (await markerState('measurement')).count).toBe(1);
	await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as { inputHandler: { deselectAll(): void } };
		viewer.inputHandler.deselectAll();
	});

	// A real marker drag must not select anything.
	await page.mouse.move(x(0.45), y(0.5));
	await page.mouse.down();
	await page.mouse.move(x(0.45) + 35, y(0.5), { steps: 6 });
	await page.mouse.up();
	await page.waitForTimeout(150);
	expect((await markerState('measurement')).selection).toBe(0);

	// A stationary click on the (moved) marker selects the measurement.
	await page.mouse.click(x(0.45) + 35, y(0.5));
	await expect.poll(async () => (await markerState('measurement')).selected).toBe(true);
	const measured = await markerState('measurement');
	expect(measured.outline).toBe(true);
	expect(measured.selection).toBe(1);

	await page.keyboard.press('Delete');
	await expect.poll(async () => (await markerState('measurement')).count).toBe(0);

	// Height profile: two clicks then right click finish; selecting one marker
	// selects the Profile parent.
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Height profile', exact: true }).click();
	await page.mouse.click(x(0.4), y(0.55));
	await page.mouse.click(x(0.55), y(0.57));
	await page.mouse.click(x(0.55), y(0.57), { button: 'right' });
	await expect.poll(async () => (await markerState('profile')).count).toBe(1);
	await page.mouse.click(x(0.4), y(0.55));
	await expect.poll(async () => (await markerState('profile')).selected).toBe(true);
	const profile = await markerState('profile');
	expect(profile.outline).toBe(true);
	expect(profile.selection).toBe(1);

	await page.keyboard.press('Delete');
	await expect.poll(async () => (await markerState('profile')).count).toBe(0);
	expect((await markerState('measurement')).count).toBe(0);

	expect(errors, errors.join('\n')).toEqual([]);
});

test('Delete acts only on the focused viewer', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	expect(await page.evaluate(() => window.__potreeUi!.createSecondViewer())).toBe(true);
	await page.evaluate(() => {
		window.__potreeUi!.addVolumeTo('main', 'A volume');
		window.__potreeUi!.addVolumeTo('second', 'B volume');
	});

	const selected = await page.evaluate(() => {
		const main = window.__potreeUi!.viewer;
		const second = window.__potreeUi!.secondViewer;
		const pick = (viewer: typeof main, name: string) => {
			const volume = viewer?.scene?.volumes?.find((candidate) => (candidate as { name?: string }).name === name);
			(viewer as unknown as { inputHandler: { toggleSelection(v: unknown): void } }).inputHandler.toggleSelection(volume);
		};
		pick(main, 'A volume');
		pick(second, 'B volume');
		main?.renderer?.domElement?.focus();
		return {
			a: (main as unknown as { inputHandler: { selection: unknown[] } }).inputHandler.selection.length,
			b: (second as unknown as { inputHandler: { selection: unknown[] } }).inputHandler.selection.length,
			focused: document.activeElement === main?.renderer?.domElement,
		};
	});
	expect(selected).toEqual({ a: 1, b: 1, focused: true });

	await page.keyboard.press('Delete');
	const afterFocusedDelete = await page.evaluate(() => {
		const main = window.__potreeUi!.viewer;
		const second = window.__potreeUi!.secondViewer;
		return {
			aVolumes: main?.scene?.volumes?.length ?? 0,
			bVolumes: second?.scene?.volumes?.length ?? 0,
			bSelection: (second as unknown as { inputHandler: { selection: unknown[] } }).inputHandler.selection.length,
		};
	});
	expect(afterFocusedDelete).toEqual({ aVolumes: 0, bVolumes: 1, bSelection: 1 });

	// Focus in unrelated host UI: neither viewer may delete anything.
	await page.evaluate(() => {
		window.__potreeUi!.addVolumeTo('main', 'A volume 2');
		const main = window.__potreeUi!.viewer;
		const second = window.__potreeUi!.secondViewer;
		const volume = main?.scene?.volumes?.find((candidate) => (candidate as { name?: string }).name === 'A volume 2');
		(main as unknown as { inputHandler: { toggleSelection(v: unknown): void } }).inputHandler.toggleSelection(volume);
		const button = document.createElement('button');
		button.id = 'host-ui-button';
		button.textContent = 'Host UI';
		document.body.appendChild(button);
		button.focus();
	});
	await page.keyboard.press('Delete');

	const afterHostDelete = await page.evaluate(() => {
		const main = window.__potreeUi!.viewer;
		const second = window.__potreeUi!.secondViewer;
		return {
			aVolumes: main?.scene?.volumes?.length ?? 0,
			bVolumes: second?.scene?.volumes?.length ?? 0,
			hostFocused: document.activeElement?.id === 'host-ui-button',
		};
	});
	expect(afterHostDelete).toEqual({ aVolumes: 1, bVolumes: 1, hostFocused: true });

	expect(errors, errors.join('\n')).toEqual([]);
});

test('sphere volume inserts by drag with radius/volume and supports cancel', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);

	const box = await canvasRect(page);
	const x = box.x + box.width * 0.52;
	const y = box.y + box.height * 0.48;

	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Sphere volume', exact: true }).click();
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 45, y + 20, { steps: 5 });
	await page.mouse.up();

	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(1);
	const sphere = await page.evaluate(() => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const volume = viewer?.scene.volumes?.find((candidate) => candidate.name === 'Sphere Volume') as
			| (ProbeVolume & { getVolume(): number })
			| undefined;
		if (!volume) return null;
		return { radius: volume.scale.x, volume: volume.getVolume() };
	});
	expect(sphere).not.toBeNull();
	expect(sphere!.radius).toBeGreaterThan(0);
	expect(sphere!.volume).toBeCloseTo((4 / 3) * Math.PI * Math.pow(sphere!.radius, 3), 4);

	// Selection works for the sphere as it does for boxes.
	await page.mouse.click(x, y);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(1);
	const selected = await page.evaluate(() => {
		const viewer = window.__potreeUi?.viewer as unknown as ProbeViewer | undefined;
		const volume = viewer?.scene.volumes?.find((candidate) => candidate.name === 'Sphere Volume');
		return viewer?.inputHandler.selection.length === 1 && Boolean(volume?.selected);
	});
	expect(selected).toBe(true);

	// Cancelling an in-flight sphere insertion leaves no object behind.
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Sphere volume', exact: true }).click();
	await page.mouse.move(x + 30, y + 30);
	await page.mouse.down();
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(1);

	await page.keyboard.press('Escape');
	expect(errors, errors.join('\n')).toEqual([]);
});
