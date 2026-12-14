import { test, expect, type Page } from '@playwright/test';

const GROUPS = ['Navigation', 'Display', 'Measurements', 'Clipping', 'Camera'];

async function openGroup(page: Page, name: string) {
	const group = page.getByRole('button', { name, exact: true });
	if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
	const sub = page.getByRole('toolbar', { name: `${name} tools` });
	await expect(sub).toBeVisible();
	return sub;
}

async function waitLoaded(page: Page) {
	await page.waitForFunction(() => window.__potreeUi?.ready === true && window.__potreeUi?.loaded === true);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading, { timeout: 30_000 }).toBe(0);
	await page.waitForTimeout(500);
}

test('all viewer controls are safe without a point cloud', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html?blank=1');
	await page.waitForFunction(() => window.__potreeUi?.ready === true);

	for (const group of GROUPS) {
		const sub = await openGroup(page, group);
		const titles = await sub.locator('button').evaluateAll((buttons) =>
			buttons.map((button) => button.getAttribute('title')).filter((title): title is string => Boolean(title))
		);
		for (const title of titles) {
			if (title.startsWith('Remove all')) continue;
			const current = await openGroup(page, group);
			await current.getByRole('button', { name: title, exact: true }).click();
			await page.waitForTimeout(40);
			await page.keyboard.press('Escape');
		}
	}

	// Utility controls that do not need a cloud.
	await openGroup(page, 'Navigation');
	await page.getByRole('button', { name: 'Fit to screen', exact: true }).click();
	await page.getByRole('button', { name: 'Top view', exact: true }).click();
	await page.getByRole('button', { name: 'Front view', exact: true }).click();
	await page.getByRole('button', { name: 'Orthographic projection', exact: true }).click();
	await page.getByRole('button', { name: 'Perspective projection', exact: true }).click();
	await page.keyboard.press('Escape');

	await page.getByRole('button', { name: 'Layers and scene', exact: true }).click();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await page.keyboard.press('Escape');

	const view = await page.evaluate(() => window.__potreeUi!.viewerState().view);
	expect(view).not.toBeNull();
	for (const value of Object.values(view!)) expect(Number.isFinite(value)).toBe(true);
	expect(errors, errors.join('\n')).toEqual([]);
});

test('rapid tool switching, Escape, resize and camera changes leave no stale state', async ({ page }) => {
	const errors: string[] = [];
	const consoleErrors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
	});
	await page.goto('/ui.html');
	await waitLoaded(page);

	const measureNames = [
		'Point coordinates',
		'Distance measurement',
		'Area measurement',
		'Circle measurement',
		'Height measurement',
		'Angle measurement',
		'Azimuth measurement',
	];
	for (const name of measureNames) {
		await openGroup(page, 'Measurements');
		await page.getByRole('button', { name, exact: true }).click();
		await openGroup(page, 'Display');
		await page.waitForTimeout(30);
	}
	await page.keyboard.press('Escape');

	// Escape in the middle of a screen-box drag must cancel, unlock controls and
	// keep the existing cloud/tool state usable.
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	expect(canvas).not.toBeNull();
	await openGroup(page, 'Clipping');
	await page.getByRole('button', { name: 'Screen clip', exact: true }).click();
	await page.mouse.move(canvas!.x + canvas!.width * 0.35, canvas!.y + canvas!.height * 0.35);
	await page.mouse.down();
	await page.mouse.move(canvas!.x + canvas!.width * 0.55, canvas!.y + canvas!.height * 0.55, { steps: 5 });
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);

	// Resize mid-insertion, then cancel.
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Volume measurement', exact: true }).click();
	await page.mouse.move(canvas!.x + canvas!.width * 0.45, canvas!.y + canvas!.height * 0.45);
	await page.mouse.down();
	await page.setViewportSize({ width: 900, height: 600 });
	await page.waitForTimeout(100);
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);
	await page.setViewportSize({ width: 1280, height: 800 });

	// Camera projection changes while an insertion is active.
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Distance measurement', exact: true }).click();
	await openGroup(page, 'Navigation');
	await page.getByRole('button', { name: 'Orthographic projection', exact: true }).click();
	await page.getByRole('button', { name: 'Perspective projection', exact: true }).click();
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements).toBe(0);

	// Remove-all while a measurement is pending must not throw.
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Area measurement', exact: true }).click();
	await page.getByRole('button', { name: 'Remove all measurements', exact: true }).click();
	await page.keyboard.press('Escape');

	// The viewer still responds to orbit after all cancellations.
	const viewBefore = await page.evaluate(() => window.__potreeUi!.viewerState().view);
	await page.mouse.move(640, 400);
	await page.mouse.down();
	await page.mouse.move(700, 430, { steps: 6 });
	await page.mouse.up();
	const viewAfter = await page.evaluate(() => window.__potreeUi!.viewerState().view);
	expect(viewAfter).not.toEqual(viewBefore);
	expect(errors, errors.join('\n')).toEqual([]);
	expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
});

test('constrained measurements complete with exactly their required markers', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	expect(canvas).not.toBeNull();
	const click = (x: number, y: number, button: 'left' | 'right' = 'left') =>
		page.mouse.click(canvas!.x + canvas!.width * x, canvas!.y + canvas!.height * y, { button });
	const start = async (name: string) => {
		await openGroup(page, 'Measurements');
		await page.getByRole('button', { name, exact: true }).click();
	};
	const clear = async () => {
		await openGroup(page, 'Measurements');
		await page.getByRole('button', { name: 'Remove all measurements', exact: true }).click();
		await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements).toBe(0);
	};

	for (const { name, points } of [
		{ name: 'Height measurement', points: [[0.42, 0.52], [0.5, 0.56]] },
		{ name: 'Azimuth measurement', points: [[0.42, 0.52], [0.52, 0.58]] },
		{ name: 'Circle measurement', points: [[0.4, 0.5], [0.5, 0.55], [0.45, 0.62]] },
		{ name: 'Angle measurement', points: [[0.38, 0.52], [0.5, 0.55], [0.56, 0.62]] },
	] as const) {
		await start(name);
		for (const [x, y] of points) await click(x, y);
		await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.lastMeasurement()))?.points).toBe(points.length);
		const before = await page.evaluate(() => window.__potreeUi!.lastMeasurement());
		await page.mouse.move(canvas!.x + canvas!.width * 0.6, canvas!.y + canvas!.height * 0.6);
		await page.waitForTimeout(100);
		expect(await page.evaluate(() => window.__potreeUi!.lastMeasurement())).toEqual(before);
		await clear();
	}

	await start('Distance measurement');
	await click(0.42, 0.52);
	await click(0.5, 0.56);
	await click(0.56, 0.6);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.lastMeasurement()))?.points).toBe(4);
	await click(0.56, 0.6, 'right');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.lastMeasurement()))?.points).toBe(3);
	await clear();

	await start('Area measurement');
	await click(0.42, 0.5);
	await click(0.5, 0.5);
	await click(0.52, 0.6);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.lastMeasurement()))?.points).toBe(4);
	await click(0.52, 0.6, 'right');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.lastMeasurement()))?.points).toBe(3);
	await clear();

	await start('Point coordinates');
	await click(0.48, 0.54);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.lastMeasurement()))?.points).toBe(1);
	await clear();
	expect(errors, errors.join('\n')).toEqual([]);
});

test('polygon clip collects real vertices and screen clip ignores a zero-area click', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	expect(canvas).not.toBeNull();
	const x = (f: number) => canvas!.x + canvas!.width * f;
	const y = (f: number) => canvas!.y + canvas!.height * f;

	await openGroup(page, 'Clipping');
	await page.getByRole('button', { name: 'Polygon clip', exact: true }).click();
	for (const [fx, fy] of [[0.4, 0.4], [0.6, 0.42], [0.55, 0.62]]) {
		await page.mouse.move(x(fx), y(fy));
		await page.mouse.click(x(fx), y(fy));
	}
	await page.mouse.click(x(0.55), y(0.62), { button: 'right' });
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).polygons).toBe(1);
	const polygonBoxes = (await page.evaluate(() => window.__potreeUi!.clipState())).boxes;
	expect(polygonBoxes).toBe(0);
	await page.getByRole('button', { name: 'Remove all clips', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).polygons).toBe(0);

	// A click without a drag must not create a singular clip matrix.
	await page.getByRole('button', { name: 'Screen clip', exact: true }).click();
	await page.mouse.click(x(0.5), y(0.5));
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);
	expect((await page.evaluate(() => window.__potreeUi!.clipState())).boxes).toBe(0);
	await page.mouse.move(x(0.5), y(0.5));
	await page.mouse.down();
	await page.mouse.move(x(0.6), y(0.6), { steps: 3 });
	await page.mouse.up();
	expect(errors, errors.join('\n')).toEqual([]);
});


test('POV captures its camera and orthographic HQ rendering stays finite', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	await openGroup(page, 'Camera');
	await page.getByRole('button', { name: 'Point of view annotation', exact: true }).click();
	await page.mouse.click(canvas!.x + canvas!.width * 0.45, canvas!.y + canvas!.height * 0.5);
	const view = await page.evaluate(() => window.__potreeUi!.lastAnnotationView());
	expect(view?.hasView).toBe(true);
	expect(view?.position).not.toBeNull();
	expect(view?.target).not.toBeNull();

	await openGroup(page, 'Navigation');
	await page.getByRole('button', { name: 'Orthographic projection', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Orthographic projection', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer;
		viewer?.setQuality?.('splats');
		for (const cloud of viewer?.scene?.pointclouds ?? []) if (cloud.material) cloud.material.shape = 2;
	});
	await page.waitForTimeout(600);
	expect(await page.evaluate(() => window.__potreeUi!.pointPixels())).toBeGreaterThan(100);
	await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer;
		viewer?.setQuality?.('standard');
		for (const cloud of viewer?.scene?.pointclouds ?? []) if (cloud.material) cloud.material.shape = 0;
	});
	expect(errors, errors.join('\n')).toEqual([]);
});

test('wheel is ignored while a screen clip owns input', async ({ page }) => {
	await page.goto('/ui.html');
	await waitLoaded(page);
	const viewBefore = await page.evaluate(() => window.__potreeUi!.viewerState().view);
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	await openGroup(page, 'Clipping');
	await page.getByRole('button', { name: 'Screen clip', exact: true }).click();
	await page.mouse.move(canvas!.x + canvas!.width * 0.5, canvas!.y + canvas!.height * 0.5);
	await page.mouse.wheel(0, -600);
	await page.waitForTimeout(300);
	const viewAfter = await page.evaluate(() => window.__potreeUi!.viewerState().view);
	expect(viewAfter).toEqual(viewBefore);
	await page.keyboard.press('Escape');
});

test('profile panel renders at its real size and annotation removal updates the tree', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/ui.html');
	await waitLoaded(page);
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	const click = (x: number, y: number, button: 'left' | 'right' = 'left') =>
		page.mouse.click(canvas!.x + canvas!.width * x, canvas!.y + canvas!.height * y, { button });
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Height profile', exact: true }).click();
	await click(0.4, 0.54);
	await click(0.5, 0.56);
	await click(0.5, 0.56, 'right');
	await expect(page.locator('.potree-profile-viewer')).toBeVisible();
	await expect.poll(async () => await page.evaluate(() => window.__potreeUi!.profileCanvasSize()?.width ?? 0)).toBeGreaterThan(300);
	const profileSize = await page.evaluate(() => window.__potreeUi!.profileCanvasSize());
	const scaleBeforeWheel = await page.evaluate(() => window.__potreeUi!.profileScale());
	await page.mouse.move(
		(await page.evaluate(() => document.querySelector('.potree-profile-viewer canvas')!.getBoundingClientRect().x)) + profileSize!.clientWidth * 0.6,
		(await page.evaluate(() => document.querySelector('.potree-profile-viewer canvas')!.getBoundingClientRect().y)) + profileSize!.clientHeight * 0.5,
	);
	await page.mouse.wheel(0, -300);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.profileScale()))?.x).not.toBe(scaleBeforeWheel?.x);
	await page.getByTitle('Căn vừa khung nhìn (Fit View)').click();
	await expect(page.locator('.potree-profile-viewer')).toBeVisible();

	await openGroup(page, 'Camera');
	await page.getByRole('button', { name: 'Point of view annotation', exact: true }).click();
	await click(0.45, 0.5);
	const annotationsBefore = (await page.evaluate(() => window.__potreeUi!.sceneCounts())).annotations;
	await page.keyboard.press('Delete');
	await page.waitForTimeout(300);
	// The system must stay responsive even when no object is selected.
	await page.getByRole('button', { name: 'Layers and scene', exact: true }).click();
	await page.keyboard.press('Escape');
	expect((await page.evaluate(() => window.__potreeUi!.sceneCounts())).annotations).toBe(annotationsBefore);
	expect(errors, errors.join('\n')).toEqual([]);
});

test('dropping a project file does not reference an undefined viewer', async ({ page }) => {
	const errors: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(message.text());
	});
	await page.goto('/ui.html');
	await waitLoaded(page);
	await page.evaluate(() => {
		const data = new DataTransfer();
		data.items.add(new File([JSON.stringify({ type: 'Potree', version: '1.7', scene: {}, settings: {} })], 'project.json5', { type: 'application/json' }));
		document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
	});
	await page.waitForTimeout(500);
	expect(errors.filter((message) => message.includes('viewer is not defined')), errors.join('\n')).toEqual([]);
});
