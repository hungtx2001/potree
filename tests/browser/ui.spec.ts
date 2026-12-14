import { test, expect, type Page } from '@playwright/test';

test.use({ hasTouch: true });

interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

async function canvasBox(page: Page): Promise<Box | null> {
	return page.evaluate(() => {
		const canvas = document.querySelector<HTMLCanvasElement>('.potree-canvas-container canvas');
		if (!canvas) return null;
		const rect = canvas.getBoundingClientRect();
		return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
	});
}

test('floating React UI: full-bleed canvas, toolbar groups, overlay drawers', async ({ page }) => {
	const pageErrors: string[] = [];
	const consoleErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
	});

	await page.goto('/ui.html');
	await page.waitForFunction(() => window.__potreeUi?.ready === true && window.__potreeUi?.loaded === true);
	await page.waitForFunction(() => (window.__potreeUi?.loadedPoints() ?? 0) > 0);
	// Wait until the point cloud actually contributes rendered pixels.
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.pointPixels()), { timeout: 30_000 })
		.toBeGreaterThan(200);
	// Let LOD streaming settle so classification changes are visible.
	await page.waitForTimeout(1500);

	const layout = await page.evaluate(() => {
		const container = document.querySelector('.potree-canvas-container');
		const canvas = document.querySelector<HTMLCanvasElement>('.potree-canvas-container canvas');
		if (!container || !canvas) return null;
		const containerRect = container.getBoundingClientRect();
		const canvasRect = canvas.getBoundingClientRect();
		return {
			container: { x: containerRect.x, y: containerRect.y, width: containerRect.width, height: containerRect.height },
			canvas: { x: canvasRect.x, y: canvasRect.y, width: canvasRect.width, height: canvasRect.height },
		};
	});
	expect(layout).not.toBeNull();
	expect(Math.abs(layout!.canvas.width - layout!.container.width)).toBeLessThan(2);
	expect(Math.abs(layout!.canvas.height - layout!.container.height)).toBeLessThan(2);
	expect(Math.abs(layout!.canvas.x - layout!.container.x)).toBeLessThan(1);

	// No legacy fixed sidebar exists in the DOM.
	await expect(page.locator('#potree_sidebar_container, .potree_sidebar_container')).toHaveCount(0);

	// Grouped toolbar: one open group at a time, second sub-bar.
	await page.getByRole('button', { name: 'Navigation', exact: true }).click();
	await expect(page.getByRole('toolbar', { name: 'Navigation tools' })).toBeVisible();
	// Toggle items expose their real state; orbit is the default navigation control.
	await expect(page.getByRole('button', { name: 'Navigation', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('button', { name: 'Measurements', exact: true })).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByRole('button', { name: 'Orbit navigation', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await page.getByRole('button', { name: 'Display', exact: true }).click();
	await expect(page.getByRole('toolbar', { name: 'Display tools' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Navigation', exact: true })).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByRole('button', { name: 'Display', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('toolbar', { name: 'Navigation tools' })).toHaveCount(0);

	// The layers drawer overlays the canvas without resizing it; the scrim closes it.
	const beforePanel = await canvasBox(page);
	await page.getByRole('button', { name: 'Layers and scene' }).click();
	await expect(page.locator('.potree-drawer')).toBeVisible();
	await expect(page.locator('.potree-scrim')).toHaveCount(1);
	const afterPanel = await canvasBox(page);
	expect(beforePanel).toEqual(afterPanel);
	// The toolbar sits above the scrim: switching drawers still works while it is open.
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Viewer settings' })).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Layers and scene' })).toHaveCount(0);
	await expect(page.locator('.potree-scrim')).toHaveCount(1);
	await page.mouse.click(40, 300);
	await expect(page.locator('.potree-drawer')).toHaveCount(0);
	await expect(page.locator('.potree-scrim')).toHaveCount(0);
	expect(await canvasBox(page)).toEqual(beforePanel);

	// Escape also closes the drawer (and its scrim).
	await page.getByRole('button', { name: 'Layers and scene' }).click();
	await expect(page.locator('.potree-scrim')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(page.locator('.potree-drawer')).toHaveCount(0);
	await expect(page.locator('.potree-scrim')).toHaveCount(0);

	// Classification panel uses the viewer API and hides rendered points.
	await page.getByRole('button', { name: 'Classification filter' }).click();
	await expect(page.locator('.potree-classification-panel')).toBeVisible();
	await page.waitForTimeout(500);

	// D1: Invert batches viewer updates; checkboxes agree in both directions.
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.allClassificationsVisible()))
		.toBe(true);
	await page.getByRole('button', { name: 'Invert', exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.allClassificationsHidden()))
		.toBe(true);
	expect(await page.evaluate(() => window.__potreeUi!.classificationAgreement())).toBe(true);
	expect(
		await page
			.locator('.potree-classification-row input[type="checkbox"]')
			.evaluateAll((boxes) => boxes.every((box) => !(box as HTMLInputElement).checked))
	).toBe(true);
	await page.getByRole('button', { name: 'Invert', exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.allClassificationsVisible()))
		.toBe(true);
	expect(await page.evaluate(() => window.__potreeUi!.classificationAgreement())).toBe(true);
	expect(
		await page
			.locator('.potree-classification-row input[type="checkbox"]')
			.evaluateAll((boxes) => boxes.every((box) => (box as HTMLInputElement).checked))
	).toBe(true);

	// R11: a cloud without a classification attribute must survive hiding class 0.
	// lion_takanawa/cloud.js declares only POSITION/COLOR/NORMAL, so the shader's
	// classification cull is compiled out and the frame must stay populated.
	await page.getByRole('button', { name: 'None', exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.allClassificationsHidden()))
		.toBe(true);
	await page.waitForTimeout(700);
	expect(
		await page.evaluate(() => window.__potreeUi!.pointPixels()),
		'unclassified cloud was culled by the classification filter'
	).toBeGreaterThan(200);
	await page.getByRole('button', { name: 'All', exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.allClassificationsHidden()))
		.toBe(false);

	// A classified fixture must still hide and restore real points.
	const classified = await page.evaluate(() =>
		window.__potreeUi!.loadCloud('/pointclouds/lion_takanawa_las/cloud.js', 'classified-las')
	);
	expect(classified?.attributes).toContain('classification');
	await expect.poll(() => page.evaluate(() => window.__potreeUi!.cloudStats().loading), { timeout: 30_000 }).toBe(0);
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.pointPixels()), { timeout: 30_000 })
		.toBeGreaterThan(200);
	await page.waitForTimeout(1500);
	expect(await page.evaluate(() => window.__potreeUi!.capture('classified-visible'))).toBe(true);
	await page.getByRole('button', { name: 'None', exact: true }).click();
	await expect
		.poll(
			async () => {
				await page.evaluate(() => window.__potreeUi!.capture('classified-hidden'));
				return page.evaluate(() => window.__potreeUi!.diff('classified-visible', 'classified-hidden'));
			},
			{ timeout: 30_000 }
		)
		.toBeGreaterThan(200);
	expect(await page.evaluate(() => window.__potreeUi!.allClassificationsHidden())).toBe(true);
	await page.getByRole('button', { name: 'All', exact: true }).click();
	await page.waitForTimeout(900);
	const restored = await page.evaluate(() => {
		window.__potreeUi!.capture('classified-restored');
		return window.__potreeUi!.diff('classified-hidden', 'classified-restored');
	});
	expect(restored, 'classification restore did not bring points back').toBeGreaterThan(200);
	await expect
		.poll(() => page.evaluate(() => window.__potreeUi!.allClassificationsHidden()))
		.toBe(false);
	await page.keyboard.press('Escape');
	await expect(page.locator('.potree-drawer')).toHaveCount(0);

	// Profile panel creates a window, binds the inserted profile, and requests real samples.
	await page.getByRole('button', { name: 'Measurements', exact: true }).click();
	await page.getByRole('button', { name: 'Height profile' }).click();
	await expect(page.locator('.potree-profile-viewer')).toBeVisible();
	expect(await page.evaluate(() => Boolean(window.__potreeUi!.viewer?.profileWindow))).toBe(true);
	const seeded = await page.evaluate(() => window.__potreeUi!.seedProfileData());
	expect(seeded.points).toBe(2);
	await expect
		.poll(async () => (await page.evaluate(() => window.__potreeUi!.profileInfo())).numPoints, { timeout: 20_000 })
		.toBeGreaterThan(0);
	const profileInfo = await page.evaluate(() => window.__potreeUi!.profileInfo());
	expect(profileInfo.bound, 'profile is bound to the window controller').toBe(true);
	expect(await page.evaluate(() => window.__potreeUi!.captureController())).toBe(true);
	await page.getByRole('button', { name: 'Close profile panel' }).click();
	await expect(page.locator('.potree-profile-viewer')).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => Boolean(window.__potreeUi!.viewer?.profileWindow))).toBe(false);
	await expect.poll(() => page.evaluate(() => Boolean(window.__potreeUi!.viewer?.profileWindowController))).toBe(false);
	expect(await page.evaluate(() => window.__potreeUi!.capturedController?._destroyed)).toBe(true);
	await page.keyboard.press('Escape');

	// D3: starting a tool and pressing Escape must not leave placeholder objects.
	const sceneCounts = () => page.evaluate(() => window.__potreeUi!.sceneCounts());
	// Regression: a valid box at origin/unit scale must survive every cancellation.
	expect(await page.evaluate(() => window.__potreeUi!.addPresetVolume())).toBeGreaterThan(0);
	expect(await page.evaluate(() => window.__potreeUi!.hasPresetVolume())).toBe(true);
	const baselineCounts = await sceneCounts();
	expect(baselineCounts.volumes).toBe(1);
	const startAndCancelMeasurement = async (buttonName: string) => {
		await page.getByRole('button', { name: 'Measurements', exact: true }).click();
		await page.getByRole('button', { name: buttonName, exact: true }).click();
		await expect.poll(async () => (await sceneCounts()).measurements).toBeGreaterThan(baselineCounts.measurements);
		await page.keyboard.press('Escape');
		await expect.poll(sceneCounts).toEqual(baselineCounts);
	};
	for (const buttonName of [
		'Point coordinates',
		'Distance measurement',
		'Area measurement',
		'Circle measurement',
		'Height measurement',
		'Angle measurement',
		'Azimuth measurement',
	]) {
		await startAndCancelMeasurement(buttonName);
	}

	await page.getByRole('button', { name: 'Measurements', exact: true }).click();
	await page.getByRole('button', { name: 'Volume measurement', exact: true }).click();
	await expect.poll(async () => (await sceneCounts()).volumes).toBeGreaterThan(baselineCounts.volumes);
	await page.keyboard.press('Escape');
	await expect.poll(sceneCounts).toEqual(baselineCounts);

	await page.getByRole('button', { name: 'Measurements', exact: true }).click();
	await page.getByRole('button', { name: 'Height profile', exact: true }).click();
	await expect(page.locator('.potree-profile-viewer')).toBeVisible();
	await expect.poll(async () => (await sceneCounts()).profiles).toBeGreaterThan(baselineCounts.profiles);
	await page.keyboard.press('Escape');
	await expect(page.locator('.potree-profile-viewer')).toHaveCount(0);
	await expect.poll(sceneCounts).toEqual(baselineCounts);

	await page.getByRole('button', { name: 'Clipping', exact: true }).click();
	await page.getByRole('button', { name: 'Clip volume', exact: true }).click();
	await expect.poll(async () => (await sceneCounts()).volumes).toBeGreaterThan(baselineCounts.volumes);
	await page.keyboard.press('Escape');
	await expect.poll(sceneCounts).toEqual(baselineCounts);

	await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
	await expect.poll(async () => (await sceneCounts()).annotations).toBeGreaterThan(baselineCounts.annotations);
	await page.keyboard.press('Escape');
	await expect.poll(sceneCounts).toEqual(baselineCounts);

	await page.getByRole('button', { name: 'Camera', exact: true }).click();
	await page.getByRole('button', { name: 'Point of view annotation', exact: true }).click();
	await expect.poll(async () => (await sceneCounts()).annotations).toBeGreaterThan(baselineCounts.annotations);
	await page.keyboard.press('Escape');
	await expect.poll(sceneCounts).toEqual(baselineCounts);

	expect(await page.evaluate(() => window.__potreeUi!.hasPresetVolume())).toBe(true);

	// Real canvas insertion lifecycle: the trailing "cursor" marker must be removed
	// before a profile reports completion, otherwise a one-click profile survives.
	const box = await canvasBox(page);
	expect(box).not.toBeNull();
	const clickAt = async (x: number, y: number, button: 'left' | 'right' = 'left') => {
		await page.mouse.click(box!.x + x, box!.y + y, { button });
	};
	const startMeasurements = async (name: string) => {
		const group = page.getByRole('button', { name: 'Measurements', exact: true });
		if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
		await page.getByRole('button', { name, exact: true }).click();
	};

	await startMeasurements('Height profile');
	await expect(page.locator('.potree-profile-viewer')).toBeVisible();
	await clickAt(box!.width * 0.42, box!.height * 0.55);
	await clickAt(box!.width * 0.42, box!.height * 0.55, 'right');
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles);
	await expect(page.locator('.potree-profile-viewer')).toHaveCount(0);

	await startMeasurements('Height profile');
	await clickAt(box!.width * 0.4, box!.height * 0.54);
	await clickAt(box!.width * 0.5, box!.height * 0.56);
	await clickAt(box!.width * 0.5, box!.height * 0.56, 'right');
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles + 1);
	expect(await page.evaluate(() => window.__potreeUi!.profilePoints())).toEqual([2]);
	// A finished profile is not touched by Escape or by starting another tool.
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles + 1);
	// Clear must also close the profile window bound to the removed profile.
	const measurementsGroup = page.getByRole('button', { name: 'Measurements', exact: true });
	if ((await measurementsGroup.getAttribute('aria-expanded')) !== 'true') await measurementsGroup.click();
	await page.getByRole('button', { name: 'Remove all measurements', exact: true }).click();
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles);
	await expect(page.locator('.potree-profile-viewer')).toHaveCount(0);
	await startMeasurements('Distance measurement');
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles);
	await page.keyboard.press('Escape');

	await startMeasurements('Distance measurement');
	await clickAt(box!.width * 0.4, box!.height * 0.5);
	await clickAt(box!.width * 0.55, box!.height * 0.5);
	await clickAt(box!.width * 0.55, box!.height * 0.5, 'right');
	await expect.poll(async () => (await sceneCounts()).measurements).toBe(baselineCounts.measurements + 1);
	expect(await page.evaluate(() => window.__potreeUi!.measurementPoints())).toEqual([2]);
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await sceneCounts()).measurements).toBe(baselineCounts.measurements + 1);

	// Point insertion: right-click cancels the placeholder, left-click keeps the point.
	await startMeasurements('Point coordinates');
	await clickAt(box!.width * 0.6, box!.height * 0.6, 'right');
	await expect.poll(async () => (await sceneCounts()).measurements).toBe(baselineCounts.measurements + 1);
	await startMeasurements('Point coordinates');
	await clickAt(box!.width * 0.6, box!.height * 0.6);
	await expect.poll(async () => (await sceneCounts()).measurements).toBe(baselineCounts.measurements + 2);
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await sceneCounts()).measurements).toBe(baselineCounts.measurements + 2);

	// A completed annotation survives Escape.
	await page.getByRole('button', { name: 'Add annotation', exact: true }).click();
	await clickAt(box!.width * 0.58, box!.height * 0.66);
	await expect.poll(async () => (await sceneCounts()).annotations).toBe(baselineCounts.annotations + 1);
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await sceneCounts()).annotations).toBe(baselineCounts.annotations + 1);

	// Switching tools mid-insertion cleans only the abandoned insertion.
	await startMeasurements('Height profile');
	await clickAt(box!.width * 0.42, box!.height * 0.5);
	await page.getByRole('button', { name: 'Display', exact: true }).click();
	// Only the abandoned profile is removed; the earlier completed profile was cleared explicitly.
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles);
	await expect(page.locator('.potree-profile-viewer')).toHaveCount(0);

	await startMeasurements('Distance measurement');
	await clickAt(box!.width * 0.45, box!.height * 0.48);
	await page.getByRole('button', { name: 'Display', exact: true }).click();
	await page.getByRole('button', { name: 'Measurements', exact: true }).click();
	await page.getByRole('button', { name: 'Area measurement', exact: true }).click();
	await page.keyboard.press('Escape');
	// Completed distance and point measurements are preserved.
	await expect.poll(async () => (await sceneCounts()).measurements).toBe(baselineCounts.measurements + 2);

	// Volume placement completes via InputHandler.onMouseUp, which keeps using
	// this.drag after dispatching `drop`; the tool's drop listener must not null it.
	const volumesBefore = (await sceneCounts()).volumes;
	await startMeasurements('Volume measurement');
	// The mouseup must run through InputHandler.onMouseUp with a non-empty hover
	// list, as it does after hovering the cloud before picking the tool.
	expect(await page.evaluate(() => window.__potreeUi!.seedHoveredVolume())).toBe(1);
	await clickAt(box!.width * 0.5, box!.height * 0.45);
	await expect.poll(async () => (await sceneCounts()).volumes).toBe(volumesBefore + 1);
	expect(await page.evaluate(() => window.__potreeUi!.removeVolumeByName('Box Volume'))).toBe(true);
	await expect.poll(async () => (await sceneCounts()).volumes).toBe(volumesBefore);

	// Touch placement: the tool-owned drag must survive touchstart, receive touch
	// moves (position/scale are only written by the volume's own `drag` listener)
	// and settle on touchend. Otherwise Escape later removes a "completed" volume.
	const touchVolumesBefore = (await sceneCounts()).volumes;
	await startMeasurements('Volume measurement');
	const touchCanvas = await canvasBox(page);
	expect(touchCanvas).not.toBeNull();
	const touchX = touchCanvas!.x + touchCanvas!.width * 0.5;
	const touchY = touchCanvas!.y + touchCanvas!.height * 0.45;
	const client = await page.context().newCDPSession(page);
	await client.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [{ x: touchX, y: touchY, id: 1 }],
	});
	await client.send('Input.dispatchTouchEvent', {
		type: 'touchMove',
		touchPoints: [{ x: touchX + 40, y: touchY + 25, id: 1 }],
	});
	await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(async () => (await sceneCounts()).volumes).toBe(touchVolumesBefore + 1);
	const touchTransform = await page.evaluate(() => window.__potreeUi!.volumeTransform('Box Volume'));
	expect(touchTransform).not.toBeNull();
	expect(Math.abs(touchTransform!.position.x) + Math.abs(touchTransform!.position.y)).toBeGreaterThan(0);
	expect(touchTransform!.scale.x).toBeGreaterThan(0);
	await page.keyboard.press('Escape');
	await expect.poll(async () => (await sceneCounts()).volumes).toBe(touchVolumesBefore + 1);
	expect(await page.evaluate(() => window.__potreeUi!.removeVolumeByName('Box Volume'))).toBe(true);
	await expect.poll(async () => (await sceneCounts()).volumes).toBe(touchVolumesBefore);

	const pageConsoleErrors = await page.evaluate(() => window.__potreeUi!.consoleErrors);
	expect(pageConsoleErrors, pageConsoleErrors.join('\n')).toEqual([]);
	expect(pageErrors, pageErrors.join('\n')).toEqual([]);
	expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);

	// A scene swap during insertion cancels it, clears the owned drag and leaves the
	// old scene without the placeholder profile.
	await startMeasurements('Height profile');
	await clickAt(box!.width * 0.4, box!.height * 0.5);
	await expect.poll(async () => (await sceneCounts()).profiles).toBe(baselineCounts.profiles + 1);
	const swapped = await page.evaluate(() => window.__potreeUi!.swapScene());
	expect(swapped).not.toBeNull();
	expect(swapped!.oldProfiles).toBe(baselineCounts.profiles);
	expect(swapped!.newProfiles).toBe(0);
	expect(swapped!.dragActive).toBe(false);
	await expect(page.locator('.potree-profile-viewer')).toHaveCount(0);

	await page.getByRole('button', { name: 'Layers and scene' }).click();
	await page.screenshot({ path: '/tmp/potree-ui-desktop.png', fullPage: false });

	// Mobile: toolbar reachable, panel fits, no horizontal overflow.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForTimeout(300);
	const mobile = await page.evaluate(() => {
		const toolbar = document.querySelector<HTMLElement>('.potree-toolbar-main');
		const toolbarRect = toolbar?.getBoundingClientRect() ?? null;
		return {
			innerWidth: window.innerWidth,
			scrollWidth: document.documentElement.scrollWidth,
			toolbar: toolbarRect
				? { x: toolbarRect.x, right: toolbarRect.right, top: toolbarRect.top, width: toolbarRect.width }
				: null,
			drawer: (() => {
				const drawer = document.querySelector<HTMLElement>('.potree-drawer');
				if (!drawer) return null;
				const rect = drawer.getBoundingClientRect();
				return { x: rect.x, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width };
			})(),
		};
	});
	expect(mobile.toolbar).not.toBeNull();
	expect(mobile.toolbar!.x).toBeGreaterThanOrEqual(0);
	expect(mobile.toolbar!.right).toBeLessThanOrEqual(mobile.innerWidth + 1);
	expect(mobile.scrollWidth).toBeLessThanOrEqual(mobile.innerWidth + 1);
	expect(mobile.drawer).not.toBeNull();
	expect(mobile.drawer!.x).toBeGreaterThanOrEqual(0);
	expect(mobile.drawer!.right).toBeLessThanOrEqual(mobile.innerWidth + 1);
	expect(mobile.drawer!.bottom).toBeLessThanOrEqual(844 + 1);

	await page.screenshot({ path: '/tmp/potree-ui-mobile.png', fullPage: false });
});

test('scene swap detaches the viewer from the old scene', async ({ page }) => {
	await page.goto('/ui.html');
	await page.waitForFunction(() => window.__potreeUi?.ready === true);

	const calls = await page.evaluate(() => {
		const api = (window as any).__potreeUi;
		const viewer = api.viewer;
		const counts = { removed: 0 };
		// Stand-in for the HQ renderer keeps the assertion on listener routing.
		viewer.hqRenderer = {
			removePointCloud: () => counts.removed++,
			reset() {},
			dispose() {},
		};

		const Scene = viewer.scene.constructor;
		const oldScene = viewer.scene;
		const newScene = new Scene();
		viewer.setScene(newScene);

		oldScene.dispatchEvent({ type: 'pointcloud_removed', pointcloud: {} });
		newScene.dispatchEvent({ type: 'pointcloud_removed', pointcloud: {} });
		const beforeDestroy = counts.removed;

		viewer.destroy();
		newScene.dispatchEvent({ type: 'pointcloud_removed', pointcloud: {} });

		return { beforeDestroy, afterDestroy: counts.removed };
	});

	expect(calls.beforeDestroy).toBe(1);
	expect(calls.afterDestroy).toBe(1);
});
