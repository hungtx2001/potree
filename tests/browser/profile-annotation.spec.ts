import { test, expect, type Page } from '@playwright/test';

interface Vec3Like {
	x: number;
	y: number;
	z: number;
	set(x: number, y: number, z: number): void;
}

interface SceneViewLike {
	position: Vec3Like;
	direction: Vec3Like;
	lookAt(x: number, y: number, z: number): void;
	getPivot(): Vec3Like;
}

interface ProfileWindowApi {
	exportCSV?: () => Blob;
}

interface ViewerProfileApi {
	profileWindow?: ProfileWindowApi;
}

interface ViewerTargetsApi {
	setShowAnnotations?: (value: boolean) => void;
}

interface AnnotationRootApi {
	add: (annotation: unknown) => void;
}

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

test('profile width drives point extraction, framing and export bytes', async ({ page }) => {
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
	const widthInput = page.locator('input[data-potree-profile-width]');
	await expect(widthInput).toBeVisible();

	// Real samples across this cloud; the initial width was derived from the
	// camera distance of the first click.
	await page.evaluate(() => window.__potreeUi!.seedProfileData());
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.profileInfo())).numPoints, { timeout: 30_000 }).toBeGreaterThan(0);
	await page.waitForTimeout(600);

	const before = await page.evaluate(() => window.__potreeUi!.profileInfo().numPoints);
	const profileWidth = await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer;
		const profiles = viewer?.scene?.profiles as unknown as Array<{ width?: number }> | undefined;
		return profiles?.[(profiles.length ?? 1) - 1]?.width ?? 1;
	});
	await widthInput.fill(String(profileWidth * 4));

	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.profileInfo())).numPoints, { timeout: 30_000 }).toBeGreaterThan(before);
	const widened = await page.evaluate(() => window.__potreeUi!.profileInfo().numPoints);
	expect(widened).toBeGreaterThan(before);

	// Export must contain the widened sample set.
	const exportResult = await page.evaluate(async () => {
		const viewer = window.__potreeUi!.viewer as unknown as ViewerProfileApi;
		const text = await viewer.profileWindow?.exportCSV?.().text();
		return { bytes: text?.length ?? 0, lines: text?.trim().split('\n').length ?? 0 };
	});
	expect(exportResult.bytes).toBeGreaterThan(0);
	expect(exportResult.lines).toBeGreaterThan(1);

	// Real Fit View click after wheel interaction.
	const initialScale = await page.evaluate(() => window.__potreeUi!.profileScale());
	const canvasBox = await page.locator('.potree-profile-viewer canvas').boundingBox();
	await page.mouse.move(canvasBox!.x + canvasBox!.width * 0.6, canvasBox!.y + canvasBox!.height * 0.5);
	await page.mouse.wheel(0, -300);
	await expect.poll(async () => (await page.evaluate(() => window.__potreeUi!.profileScale()))?.x).not.toBe(initialScale?.x);
	const wheelScale = await page.evaluate(() => window.__potreeUi!.profileScale());

	await page.getByTitle('Căn vừa khung nhìn (Fit View)').click();
	await page.waitForTimeout(400);
	const fitted = await page.evaluate(() => window.__potreeUi!.profileScale());
	expect(Number.isFinite(fitted?.x)).toBe(true);
	expect(fitted!.x).toBeGreaterThan(0);
	expect(fitted!.x).not.toBe(wheelScale!.x);
	// Fit restores the data framing rather than leaving the wheel zoom in place.
	expect(Math.abs(fitted!.x - initialScale!.x)).toBeLessThan(Math.max(initialScale!.x * 0.05, 1e-9));
	expect(errors, errors.join('\n')).toEqual([]);
});

test('annotation global hide/show, POV restore and scene switch', async ({ page }) => {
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

	const annotationState = () => page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer;
		const annotations = viewer?.scene?.annotations?.children as Array<Record<string, unknown>> | undefined;
		const annotation = annotations?.[annotations.length - 1];
		const element = annotation?.domElement as HTMLElement | undefined;
		return {
			visible: Boolean(annotation?.visible),
			display: element?.style.display ?? null,
			markerVisible: (annotation?.marker as { visible?: boolean } | undefined)?.visible ?? null,
		};
	});

	await expect.poll(async () => (await annotationState()).markerVisible).toBe(true);

	await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as ViewerTargetsApi;
		viewer.setShowAnnotations?.(false);
	});
	await expect.poll(async () => (await annotationState()).display).toBe('none');
	expect((await annotationState()).markerVisible).toBe(false);
	expect(await page.evaluate(() => {
		const element = document.querySelector<HTMLElement>('.annotation');
		if (!element) return true;
		const rect = element.getBoundingClientRect();
		const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
		return hit === element || element.contains(hit);
	})).toBe(false);

	await page.evaluate(() => {
		const viewer = window.__potreeUi!.viewer as unknown as ViewerTargetsApi;
		viewer.setShowAnnotations?.(true);
	});
	await expect.poll(async () => (await annotationState()).display).not.toBe('none');
	await expect.poll(async () => (await annotationState()).markerVisible).toBe(true);

	// Scene switch: keep the annotation and register it in the new scene.
	await page.evaluate(() => {
		const windowWithAnnotation = window as Window & { __savedAnnotation?: unknown };
		const viewer = window.__potreeUi!.viewer;
		const annotations = viewer?.scene?.annotations?.children as Array<Record<string, unknown>>;
		windowWithAnnotation.__savedAnnotation = annotations[annotations.length - 1];
	});
	const swap = await page.evaluate(() => window.__potreeUi!.swapScene());
	expect(swap).not.toBeNull();
	await page.evaluate(() => {
		const windowWithAnnotation = window as Window & { __savedAnnotation?: unknown };
		const annotations = window.__potreeUi!.viewer?.scene?.annotations as unknown as AnnotationRootApi;
		annotations.add(windowWithAnnotation.__savedAnnotation);
	});
	await page.waitForTimeout(300);

	// Put the camera back at the stored POV, then move it slightly so clicking the
	// annotation title has an observable effect.
	await page.evaluate(() => {
		const target = (window.__potreeUi!.lastAnnotationView()?.target ?? [0, 0, 0]) as [number, number, number];
		const position = (window.__potreeUi!.lastAnnotationView()?.position ?? [0, 0, 0]) as [number, number, number];
		const sceneView = window.__potreeUi!.viewer?.scene?.view as unknown as SceneViewLike | undefined;
		if (!sceneView) return;
		sceneView.position.set(position[0], position[1], position[2]);
		sceneView.lookAt(target[0], target[1], target[2]);
		sceneView.position.set(position[0] + 3, position[1] + 2, position[2] - 4);
		sceneView.lookAt(target[0] + 1, target[1] - 2, target[2] + 1);
	});
	await page.waitForTimeout(200);
	const title = page.locator('.annotation .annotation-label', { hasText: 'Point of View' }).first();
	await expect(title).toBeVisible({ timeout: 10_000 });
	await title.click();
	await expect.poll(async () => page.evaluate(() => {
		const view = window.__potreeUi!.viewer?.scene?.view as unknown as SceneViewLike | undefined;
		const target = (window.__potreeUi!.lastAnnotationView()?.target ?? [0, 0, 0]) as [number, number, number];
		if (!view) return Number.POSITIVE_INFINITY;
		const pivot = view.getPivot();
		return Math.hypot(pivot.x - target[0], pivot.y - target[1], pivot.z - target[2]);
	}), { timeout: 10_000 }).toBeLessThan(0.01);
	await expect.poll(async () => page.evaluate(() => {
		const view = window.__potreeUi!.viewer?.scene?.view as unknown as SceneViewLike | undefined;
		const position = (window.__potreeUi!.lastAnnotationView()?.position ?? [0, 0, 0]) as [number, number, number];
		if (!view) return Number.POSITIVE_INFINITY;
		return Math.hypot(view.position.x - position[0], view.position.y - position[1], view.position.z - position[2]);
	}), { timeout: 10_000 }).toBeLessThan(0.01);
	const orientation = await page.evaluate(() => {
		const view = window.__potreeUi!.viewer?.scene?.view as unknown as SceneViewLike | undefined;
		const position = (window.__potreeUi!.lastAnnotationView()?.position ?? [0, 0, 0]) as [number, number, number];
		const target = (window.__potreeUi!.lastAnnotationView()?.target ?? [0, 0, 0]) as [number, number, number];
		if (!view) return 0;
		const dx = target[0] - position[0];
		const dy = target[1] - position[1];
		const dz = target[2] - position[2];
		const length = Math.hypot(dx, dy, dz);
		if (length === 0) return 1;
		return (view.direction.x * dx + view.direction.y * dy + view.direction.z * dz) / length;
	});
	expect(orientation).toBeGreaterThan(0.999);
	expect(errors, errors.join('\n')).toEqual([]);
});
