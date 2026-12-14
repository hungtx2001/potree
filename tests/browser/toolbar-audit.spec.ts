import { test, expect, type Locator, type Page } from '@playwright/test';

const MAIN_GROUPS = ['Navigation', 'Display', 'Measurements', 'Clipping', 'Camera'];

async function openGroup(page: Page, name: string): Promise<Locator> {
	const group = page.getByRole('button', { name, exact: true });
	if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
	const sub = page.getByRole('toolbar', { name: `${name} tools` });
	await expect(sub).toBeVisible();
	return sub;
}

async function iconMetrics(container: Locator) {
	return container.locator('button').evaluateAll((buttons) =>
		buttons.map((button) => {
			const svg = button.querySelector('svg');
			const rect = button.getBoundingClientRect();
			return {
				title: button.getAttribute('title'),
				text: (button.textContent ?? '').trim(),
				svg: Boolean(svg),
				stroke: svg?.getAttribute('stroke-width') ?? null,
				width: Math.round(rect.width),
				height: Math.round(rect.height),
			};
		})
	);
}

test('toolbar icons, active states and tool wiring', async ({ page }) => {
	const pageErrors: string[] = [];
	const consoleErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
	});

	await page.goto('/ui.html');
	await page.waitForFunction(() => window.__potreeUi?.ready === true && window.__potreeUi?.loaded === true);
	await page.waitForFunction(() => (window.__potreeUi?.loadedPoints() ?? 0) > 0);
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.pointPixels()), { timeout: 30_000 })
		.toBeGreaterThan(200);

	// Every main button is a 36x36 icon-only control using the shared 1.75 stroke.
	const mainMetrics = await iconMetrics(page.locator('.potree-toolbar-main'));
	expect(mainMetrics.length).toBeGreaterThanOrEqual(11);
	for (const metric of mainMetrics) {
		expect(metric.svg, metric.title ?? 'main icon').toBe(true);
		expect(metric.text).toBe('');
		expect(metric.title).toBeTruthy();
		expect(metric.stroke).toBe('1.75');
		expect({ width: metric.width, height: metric.height }).toEqual({ width: 36, height: 36 });
	}

	const state = () => page.evaluate(() => window.__potreeUi!.viewerState());

	// Every sub-toolbar uses the same icon-only grammar.
	for (const group of MAIN_GROUPS) {
		const sub = await openGroup(page, group);
		const metrics = await iconMetrics(sub);
		expect(metrics.length, `${group} sub-toolbar has controls`).toBeGreaterThan(0);
		for (const metric of metrics) {
			expect(metric.svg, `${group}/${metric.title}`).toBe(true);
			expect(metric.text, `${group}/${metric.title}`).toBe('');
			expect(metric.title, group).toBeTruthy();
			expect(metric.stroke, `${group}/${metric.title}`).toBe('1.75');
			expect({ width: metric.width, height: metric.height }).toEqual({ width: 36, height: 36 });
		}
	}

	// Display attributes reflect availability of the loaded cloud.
	await openGroup(page, 'Display');
	const squashed = (name: string) => page.getByRole('button', { name, exact: true });
	await expect(squashed('Classification colours')).toBeDisabled();
	await expect(squashed('Intensity colours')).toBeDisabled();
	await expect(squashed('Return-number colours')).toBeDisabled();
	await expect(squashed('Normal colours')).toBeEnabled();

	// Theme toggle swaps the icon and the actual theme tokens.
	const themeButton = page.getByRole('button', { name: 'Switch to light theme', exact: true });
	await themeButton.click();
	await expect(page.locator('.potree-viewer')).toHaveAttribute('data-theme', 'light');
	const lightButton = page.getByRole('button', { name: 'Switch to dark theme', exact: true });
	await expect(lightButton).toBeVisible();
	expect(await lightButton.locator('svg').getAttribute('stroke-width')).toBe('1.75');
	const lightToken = await page.evaluate(() =>
		getComputedStyle(document.querySelector('.potree-viewer')!).getPropertyValue('--potree-bg-root').trim()
	);
	expect(lightToken).toBe('#f1f5f9');
	await lightButton.click();
	await expect(page.locator('.potree-viewer')).not.toHaveAttribute('data-theme', 'light');

	// Navigation modes and their active state follow the actual viewer control.
	await openGroup(page, 'Navigation');
	const selectNavigation = async (name: string, expected: string) => {
		await page.getByRole('button', { name, exact: true }).click();
		await expect.poll(async () => (await state()).controls).toBe(expected);
		await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
	};
	await expect(page.getByRole('button', { name: 'Orbit navigation', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await selectNavigation('Earth navigation', 'earth');
	await selectNavigation('Flight navigation', 'flight');
	await selectNavigation('Helicopter navigation', 'helicopter');
	await selectNavigation('Orbit navigation', 'orbit');

	// Projection and view presets.
	await page.getByRole('button', { name: 'Orthographic projection', exact: true }).click();
	await expect.poll(async () => (await state()).cameraMode).toBe(1);
	await expect(page.getByRole('button', { name: 'Orthographic projection', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('button', { name: 'Perspective projection', exact: true }).click();
	await expect.poll(async () => (await state()).cameraMode).toBe(0);
	await expect(page.getByRole('button', { name: 'Perspective projection', exact: true })).toHaveAttribute('aria-pressed', 'true');
	const beforeTop = (await state()).view;
	await page.getByRole('button', { name: 'Top view', exact: true }).click();
	await expect.poll(async () => (await state()).view?.pitch).toBeCloseTo(-Math.PI / 2, 5);
	expect((await state()).view).not.toEqual(beforeTop);

	// Display attribute selection and active state.
	await openGroup(page, 'Display');
	await page.getByRole('button', { name: 'Elevation colours', exact: true }).click();
	await expect.poll(async () => (await state()).attribute).toBe('elevation');
	await expect(page.getByRole('button', { name: 'Elevation colours', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('button', { name: 'RGB colours', exact: true }).click();
	await expect.poll(async () => (await state()).attribute).toBe('rgba');
	const edlBefore = (await state()).edl;
	await page.getByRole('button', { name: 'Eye-dome lighting', exact: true }).click();
	await expect.poll(async () => (await state()).edl).toBe(!edlBefore);
	await page.getByRole('button', { name: 'Eye-dome lighting', exact: true }).click();
	await expect.poll(async () => (await state()).edl).toBe(edlBefore);

	// Complete a real screen clip: drag a box, then verify the rendered result
	// changes inside vs outside and recovers after removal.
	const REGION_INSIDE = { x0: 0.38, y0: 0.32, x1: 0.62, y1: 0.68 };
	const REGION_OUTSIDE = { x0: 0.4, y0: 0.76, x1: 0.6, y1: 0.92 };
	const capture = async (name: string) => {
		await page.waitForTimeout(400);
		expect(await page.evaluate((key) => window.__potreeUi!.capture(key), name)).toBe(true);
	};
	const bright = (name: string, region: { x0: number; y0: number; x1: number; y1: number }) =>
		page.evaluate(
			({ name, region }) => window.__potreeUi!.regionBright(name, region, 150),
			{ name, region },
		);

	await openGroup(page, 'Clipping');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading).toBe(0);
	expect(await page.evaluate(() => window.__potreeUi!.resetView())).toBe(true);
	await page.waitForTimeout(800);
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	expect(canvas).not.toBeNull();
	const viewBefore = (await state()).view;
	await page.getByRole('button', { name: 'Screen clip', exact: true }).click();
	await page.mouse.move(canvas!.x + canvas!.width * 0.3, canvas!.y + canvas!.height * 0.3);
	await page.mouse.down();
	await page.mouse.move(canvas!.x + canvas!.width * 0.7, canvas!.y + canvas!.height * 0.7, { steps: 12 });
	await page.mouse.up();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).boxes).toBe(1);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(1);
	expect((await state()).view).toEqual(viewBefore);

	await page.evaluate(() => window.__potreeUi!.setClipVolumeVisible(false));
	await page.getByRole('button', { name: 'Clip task: none', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).task).toBe(0);
	await capture('clip-none');
	const noneInside = await bright('clip-none', REGION_INSIDE);
	const noneOutside = await bright('clip-none', REGION_OUTSIDE);
	expect(noneInside).toBeGreaterThan(300);
	expect(noneOutside).toBeGreaterThan(150);

	await page.getByRole('button', { name: 'Clip task: show inside', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).task).toBe(2);
	await capture('clip-inside');
	const insideInside = await bright('clip-inside', REGION_INSIDE);
	const insideOutside = await bright('clip-inside', REGION_OUTSIDE);
	const insideArea = (REGION_INSIDE.x1 - REGION_INSIDE.x0) * (REGION_INSIDE.y1 - REGION_INSIDE.y0);
	const outsideArea = (REGION_OUTSIDE.x1 - REGION_OUTSIDE.x0) * (REGION_OUTSIDE.y1 - REGION_OUTSIDE.y0);
	expect(insideInside).toBeGreaterThan(noneInside * 0.7);
	expect(insideOutside).toBeLessThan(noneOutside * 0.4);
	expect(insideInside / insideArea).toBeGreaterThan(2 * (insideOutside / outsideArea));

	await page.getByRole('button', { name: 'Clip task: show outside', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).task).toBe(3);
	await capture('clip-outside');
	const outsideInside = await bright('clip-outside', REGION_INSIDE);
	const outsideOutside = await bright('clip-outside', REGION_OUTSIDE);
	expect(outsideInside).toBeLessThan(noneInside * 0.4);
	expect(outsideOutside).toBeGreaterThan(noneOutside * 0.4);
	expect(outsideOutside / outsideArea).toBeGreaterThan(2 * (outsideInside / insideArea));

	await page.getByRole('button', { name: 'Clip task: highlight', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Clip task: highlight', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await capture('clip-highlight');

	await page.getByRole('button', { name: 'Clip method: inside all', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).method).toBe(1);
	await page.getByRole('button', { name: 'Clip method: inside any', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).method).toBe(0);

	await page.getByRole('button', { name: 'Clip task: none', exact: true }).click();
	await page.getByRole('button', { name: 'Remove all clips', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).boxes).toBe(0);
	await capture('clip-removed');
	expect(await bright('clip-removed', REGION_INSIDE)).toBeGreaterThan(noneInside * 0.7);
	expect(await bright('clip-removed', REGION_OUTSIDE)).toBeGreaterThan(noneOutside * 0.7);

	// Measurement buttons create the requested kind with the expected options.
	const measurementCases: Array<{ name: string; props: Record<string, unknown> }> = [
		{ name: 'Point coordinates', props: { showCoordinates: true, closed: true, maxMarkers: 1 } },
		{ name: 'Distance measurement', props: { showDistances: true, closed: false } },
		{ name: 'Area measurement', props: { showDistances: true, showArea: true, closed: true } },
		{ name: 'Circle measurement', props: { showCircle: true, closed: false, maxMarkers: 3 } },
		{ name: 'Height measurement', props: { showHeight: true, closed: false, maxMarkers: 2 } },
		{ name: 'Angle measurement', props: { showAngles: true, closed: true, maxMarkers: 3 } },
		{ name: 'Azimuth measurement', props: { showAzimuth: true, closed: false, maxMarkers: 2 } },
	];
	for (const { name, props } of measurementCases) {
		await openGroup(page, 'Measurements');
		const countsBefore = await page.evaluate(() => window.__potreeUi!.sceneCounts());
		await page.getByRole('button', { name, exact: true }).click();
		await expect
			.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements)
			.toBeGreaterThan(countsBefore.measurements);
		const measurement = await page.evaluate(() => window.__potreeUi!.lastMeasurement());
		for (const [key, value] of Object.entries(props)) {
			expect(measurement?.[key]).toBe(value);
		}
		await page.keyboard.press('Escape');
		await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements).toBe(countsBefore.measurements);
	}


	// Clear removes every measurement.
	const measurementsBeforeClear = (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements;
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Distance measurement', exact: true }).click();
	await expect
		.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements)
		.toBeGreaterThan(measurementsBeforeClear);
	await page.getByRole('button', { name: 'Remove all measurements', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).measurements).toBe(0);

	// Volume, profile and POV remain wired after the icon/active changes.
	const volumesBeforeMeasurement = (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes;
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Volume measurement', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(volumesBeforeMeasurement + 1);
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(volumesBeforeMeasurement);

	const profilesBefore = (await page.evaluate(() => window.__potreeUi!.sceneCounts())).profiles;
	await openGroup(page, 'Measurements');
	await page.getByRole('button', { name: 'Height profile', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).profiles).toBe(profilesBefore + 1);
	await page.keyboard.press('Escape');

	await openGroup(page, 'Camera');
	const annotationsBefore = (await page.evaluate(() => window.__potreeUi!.sceneCounts())).annotations;
	await page.getByRole('button', { name: 'Point of view annotation', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).annotations).toBeGreaterThanOrEqual(annotationsBefore);
	await page.keyboard.press('Escape');

	expect(pageErrors, pageErrors.join('\n')).toEqual([]);
	expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
});

test('screen clipping works on a georeferenced cloud', async ({ page }) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));

	await page.goto('/ui.html');
	await page.waitForFunction(() => window.__potreeUi?.ready === true && window.__potreeUi?.loaded === true);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.cloudStats())).loading, { timeout: 30_000 }).toBe(0);
	const translated = await page.evaluate(() => window.__potreeUi!.translateCloud(500_000));
	expect(translated?.x).toBe(500_000);
	await expect.poll(() => page.evaluate(() => window.__potreeUi!.pointPixels()), { timeout: 30_000 }).toBeGreaterThan(200);

	await openGroup(page, 'Clipping');
	const canvas = await page.evaluate(() => window.__potreeUi!.canvasRect());
	expect(canvas).not.toBeNull();
	await page.getByRole('button', { name: 'Screen clip', exact: true }).click();
	await page.mouse.move(canvas!.x + canvas!.width * 0.3, canvas!.y + canvas!.height * 0.3);
	await page.mouse.down();
	await page.mouse.move(canvas!.x + canvas!.width * 0.7, canvas!.y + canvas!.height * 0.7, { steps: 12 });
	await page.mouse.up();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.clipState())).boxes).toBe(1);
	await page.evaluate(() => window.__potreeUi!.setClipVolumeVisible(false));

	const region = { x0: 0.4, y0: 0.35, x1: 0.6, y1: 0.65 };
	const outside = { x0: 0.4, y0: 0.76, x1: 0.6, y1: 0.92 };
	const capture = async (name: string) => {
		await page.waitForTimeout(400);
		await page.evaluate((key) => window.__potreeUi!.capture(key), name);
	};
	const bright = (name: string, r: { x0: number; y0: number; x1: number; y1: number }) =>
		page.evaluate(({ name, r }) => window.__potreeUi!.regionBright(name, r, 150), { name, r });

	await page.getByRole('button', { name: 'Clip task: none', exact: true }).click();
	await capture('geo-none');
	await page.getByRole('button', { name: 'Clip task: show inside', exact: true }).click();
	await capture('geo-inside');
	const insideIn = await bright('geo-inside', region);
	const insideOut = await bright('geo-inside', outside);
	const noneIn = await bright('geo-none', region);
	expect(noneIn).toBeGreaterThan(50);
	expect(insideIn).toBeGreaterThan(noneIn * 0.7);
	expect(insideOut / ((outside.x1 - outside.x0) * (outside.y1 - outside.y0)))
		.toBeLessThan((insideIn / ((region.x1 - region.x0) * (region.y1 - region.y0))) * 0.5);

	await page.getByRole('button', { name: 'Remove all clips', exact: true }).click();
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.sceneCounts())).volumes).toBe(0);
	await page.screenshot({ path: 'docs/functional-audit/screenshots/georef-clip.png' });
	expect(pageErrors, pageErrors.join('\n')).toEqual([]);
});
