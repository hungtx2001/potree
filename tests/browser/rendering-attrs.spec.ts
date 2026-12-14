import { test, expect, type Page } from '@playwright/test';

interface Stats {
	nonBackground: number;
	nonBackgroundRatio: number;
	uniqueColors: number;
	meanLuminance: number;
	hash: number;
}

declare global {
	interface Window {
		__attrs: AttrsState;
	}
}

interface AttrsState {
	ready: boolean;
	errors: string[];
	warnings: Array<{ property: string; value: number }>;
	stats: Stats | null;
	api: {
		setMode(mode: string): Promise<Stats>;
		setActiveAttribute(name: string): Promise<Stats>;
		setFilter(name: string, range: [number, number]): void;
		resetFilters(): void;
		setClassificationVisible(key: number, visible: boolean): void;
		setHQ(value: boolean): void;
		setShape(value: number): void;
		setOpacity(value: number): void;
		capture(): Promise<Stats>;
		attributeNames(): string[];
		rangeOf(name: string): [number, number];
		membersInRange(name: string, min: number, max: number): number;
		activeAttributeName(): string | null;
		hqCapabilities(): { shape: boolean | null; circle: boolean | null; opacity: boolean | null; fullOpacity: boolean | null };
	};
}

async function boot(page: Page, query: string): Promise<AttrsState> {
	const failed: string[] = [];
	page.on('pageerror', (error) => failed.push(error.message));
	await page.goto(`/rendering-attrs.html?${query}`);
	await page.waitForFunction(() => (window as unknown as { __attrs?: { ready: boolean } }).__attrs?.ready === true, null, {
		timeout: 180_000,
	});
	const state = (await page.evaluate(() => (window as unknown as { __attrs: AttrsState }).__attrs))!;
	expect(state.errors, state.errors.join('\n')).toEqual([]);
	expect(failed, failed.join('\n')).toEqual([]);
	return state;
}

async function waitFrames(page: Page): Promise<void> {
	await page.waitForTimeout(500);
}

test.describe.serial('attribute and filter rendering', () => {
	test('GPS time mode renders and its filter follows the fixture values', async ({ page }) => {
		// The in-repo COPC fixture declares a GpsTime dimension but stores zeros
		// for every point; the decoder precision test uses known float64 records.
		const state = await boot(page, 'dataset=/pointclouds/lion_takanawa.copc.laz&mode=rgba');
		const rgb = state.stats!;
		expect(rgb.nonBackground).toBeGreaterThan(200);

		const gps = await page.evaluate(() => window.__attrs.api.setMode('gps time'));
		expect(gps.nonBackground, 'GPS mode rendered no points').toBeGreaterThan(200);
		expect(gps.hash, 'GPS and RGB frames are identical').not.toBe(rgb.hash);

		const [min, max] = await page.evaluate(() => window.__attrs.api.rangeOf('gps-time'));
		expect([min, max]).toEqual([0, 0]);
		const members = await page.evaluate(
			([low, high]) => window.__attrs.api.membersInRange('gps-time', low, high),
			[min, max] as [number, number],
		);
		expect(members, 'loaded points carry no GPS time').toBeGreaterThan(100);

		await page.evaluate(() => window.__attrs.api.setFilter('gps-time', [1, 2]));
		await waitFrames(page);
		const empty = await page.evaluate(() => window.__attrs.api.capture());
		expect(empty.nonBackground, 'GPS filter outside the real range still drew points').toBeLessThan(50);

		await page.evaluate(() => window.__attrs.api.resetFilters());
		await waitFrames(page);
		const restored = await page.evaluate(() => window.__attrs.api.capture());
		expect(restored.nonBackground, 'GPS filter reset did not restore points').toBeGreaterThan(200);
	});

	test('return-number filter culls only points outside the declared range', async ({ page }) => {
		const state = await boot(page, 'dataset=/pointclouds/lion_takanawa.copc.laz&mode=rgba');
		expect(state.stats!.nonBackground).toBeGreaterThan(200);

		const [, max] = await page.evaluate(() => window.__attrs.api.rangeOf('return number'));
		expect(Number.isFinite(max)).toBe(true);

		await page.evaluate((value) => window.__attrs.api.setFilter('return number', [value + 100, value + 200]), max);
		await waitFrames(page);
		const empty = await page.evaluate(() => window.__attrs.api.capture());
		expect(empty.nonBackground, 'return-number filter did not cull').toBeLessThan(50);

		await page.evaluate(() => window.__attrs.api.resetFilters());
		await waitFrames(page);
		const restored = await page.evaluate(() => window.__attrs.api.capture());
		expect(restored.nonBackground).toBeGreaterThan(200);
	});

	test('a cloud without classification survives hiding class 0', async ({ page }) => {
		const state = await boot(page, 'dataset=/pointclouds/lion_takanawa_normals/cloud.js&mode=rgba');
		expect(state.stats!.nonBackground).toBeGreaterThan(200);
		expect(await page.evaluate(() => window.__attrs.api.attributeNames())).not.toContain('classification');

		await page.evaluate(() => window.__attrs.api.setClassificationVisible(0, false));
		await waitFrames(page);
		const hiddenClass0 = await page.evaluate(() => window.__attrs.api.capture());
		expect(hiddenClass0.nonBackground, 'missing classification attribute culled the cloud').toBeGreaterThan(200);

		// Classification is not selectable on this cloud; the RGBA mode stays active.
		await page.evaluate(() => window.__attrs.api.setMode('classification'));
		const active = await page.evaluate(() => window.__attrs.api.activeAttributeName());
		expect(active).not.toBe('classification');
	});

	test('real Potree normals are selectable and shaded', async ({ page }) => {
		const state = await boot(page, 'dataset=/pointclouds/lion_takanawa_normals/cloud.js&mode=rgba');
		const rgb = state.stats!;
		const normal = await page.evaluate(() => window.__attrs.api.setMode('normals'));
		expect(await page.evaluate(() => window.__attrs.api.activeAttributeName())).toBe('normal');
		expect(normal.nonBackground, 'normal mode rendered no points').toBeGreaterThan(200);
		expect(normal.uniqueColors, 'normal shading is flat').toBeGreaterThan(3);
		expect(normal.hash).not.toBe(rgb.hash);
	});

	test('EPT extra dimension renders as an attribute', async ({ page }) => {
		const state = await boot(page, 'dataset=/pointclouds/lion_takanawa_ept_bin/ept.json&mode=rgba');
		expect(await page.evaluate(() => window.__attrs.api.attributeNames())).toContain('OriginId');

		const extra = await page.evaluate(() => window.__attrs.api.setActiveAttribute('OriginId'));
		expect(extra.nonBackground, 'extra attribute rendered no points').toBeGreaterThan(200);
		expect(extra.uniqueColors, 'extra attribute is a flat fallback').toBeGreaterThan(3);
	});

	test('HQ surfaces unsupported shape/opacity instead of claiming support', async ({ page }) => {
		const state = await boot(page, 'dataset=/pointclouds/lion_takanawa.copc.laz&mode=rgba&hq=1');
		expect(state.stats!.nonBackground, 'HQ circle/full-opacity mode rendered no points').toBeGreaterThan(200);
		const capabilities = await page.evaluate(() => window.__attrs.api.hqCapabilities());
		expect(capabilities.circle).toBe(true);
		expect(capabilities.shape).toBe(false);
		expect(capabilities.fullOpacity).toBe(true);
		expect(capabilities.opacity).toBe(false);

		await page.evaluate(() => {
			window.__attrs.api.setShape(0);
			window.__attrs.api.setOpacity(0.5);
		});
		await waitFrames(page);
		await page.evaluate(() => window.__attrs.api.capture());
		const warnings = (await page.evaluate(() => window.__attrs.warnings)).map((warning) => warning.property);
		expect(warnings).toContain('shape');
		expect(warnings).toContain('opacity');

		// The supported circle/full-opacity frame still renders.
		const after = await page.evaluate(() => window.__attrs.api.capture());
		expect(after.nonBackground).toBeGreaterThan(200);
	});
});
