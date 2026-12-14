import { test, expect } from '@playwright/test';

test('loads every supported format, decodes LAZ and disposes viewers', async ({ page }) => {
	const failed: string[] = [];
	page.on('response', (response) => {
		if (response.status() >= 400) {
			failed.push(`${response.status()} ${response.url()}`);
		}
	});
	page.on('pageerror', (error) => failed.push(`pageerror ${error.message}`));

	await page.goto('/');
	await page.waitForFunction(() => window.__potreeTest?.done === true, null, { timeout: 330_000 });
	const results = (await page.evaluate(() => window.__potreeTest))!;
	expect(results, 'test state missing').toBeDefined();

	const datasets = results.datasets ?? [];
	const consoleErrors = results.consoleErrors ?? [];

	expect(results.fatal, results.fatal).toBeUndefined();
	expect(datasets.map((d) => d.name)).toEqual([
		'@hungtx2001/potree',
		'potree1',
		'potree1-las',
		'potree1-laz',
		'copc',
		'ept-bin',
		'ept-laz',
		'ept-zst',
	]);

	const potree20 = datasets.find((d) => d.name === '@hungtx2001/potree');
	expect(potree20?.nonRootLoaded, JSON.stringify(potree20)).toBe(true);
	expect(Number(potree20?.maxLoadedLevel) || 0).toBeGreaterThan(0);

	for (const dataset of datasets) {
		expect(Number(dataset.changedPixels) || 0, `${dataset.name}: no pixels changed vs baseline`).toBeGreaterThan(200);
		expect(dataset.ok, `${dataset.name}: ${dataset.error || JSON.stringify(dataset)}`).toBe(true);
		expect(dataset.timedOut, `${dataset.name} timed out`).toBeFalsy();
	}

	expect(results.lazDirect?.ok, JSON.stringify(results.lazDirect)).toBe(true);
	expect(results.lifecycle?.ok, JSON.stringify(results.lifecycle)).toBe(true);
	const filter = results.classificationFilter;
	if (!filter) throw new Error('classification filter result missing');
	expect(filter.classifiedAttributes, 'classified fixture has no classification attribute').toContain('classification');
	expect(filter.unclassifiedAttributes, 'unclassified fixture gained a classification attribute').not.toContain('classification');
	expect(filter.classifiedVisible, JSON.stringify(filter)).toBeGreaterThan(200);
	expect(filter.classifiedHidden, JSON.stringify(filter)).toBeLessThan(filter.classifiedVisible! * 0.2);
	expect(filter.classifiedRestored, JSON.stringify(filter)).toBeGreaterThan(200);
	expect(filter.unclassifiedVisible, JSON.stringify(filter)).toBeGreaterThan(200);
	expect(filter.unclassifiedHidden, 'R11: unclassified cloud was culled').toBeGreaterThan(200);
	expect(Number(results.afterRemoveChangedPixels) || 0, 'removed point cloud still renders pixels').toBeLessThan(200);
	expect(failed, failed.join('\n')).toEqual([]);
	expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);

	await page.screenshot({ path: 'test-results/final.png', fullPage: false });
});
