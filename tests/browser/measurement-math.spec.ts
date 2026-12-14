import { test, expect, type Page } from '@playwright/test';

/**
 * M01-M07 business-result checks. Each tool is started through the real React
 * toolbar; the harness then places the measurement at exact world coordinates
 * (a click can only pick a cloud point), and the spec compares the tool's own
 * computed values and rendered label text with independent constants.
 */

async function boot(page: Page): Promise<void> {
	await page.goto('/ui.html?blank=1');
	await page.waitForFunction(() => window.__potreeUi?.ready === true);
}

async function startMeasurement(page: Page, buttonName: string): Promise<void> {
	const group = page.getByRole('button', { name: 'Measurements', exact: true });
	if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
	await page.getByRole('button', { name: buttonName, exact: true }).click();
}

async function setPoints(page: Page, points: [number, number, number][]) {
	const placed = await page.evaluate((coordinates) => window.__potreeUi!.setMeasurementPoints(coordinates), points);
	expect(placed?.points, `measurement accepted ${JSON.stringify(points)}`).toBe(points.length);
	const snapshot = await page.evaluate(() => window.__potreeUi!.measurementSnapshot());
	expect(snapshot).not.toBeNull();
	return snapshot!;
}

test('M01 point measurement: coordinate label for raw world coordinates', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Point coordinates');

	const local = await setPoints(page, [[1.23456, 2.34567, 3.45678]]);
	expect(local.coordinateLabels[0]).toEqual({ text: '1.235 / 2.346 / 3.457', visible: true });

	const offset = await setPoints(page, [[500000, 500000, 0]]);
	expect(offset.coordinateLabels[0]).toEqual({ text: '500,000.000 / 500,000.000 / 0.000', visible: true });
});

test('M02 distance: 3-4-5, polyline and 500000 offset', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Distance measurement');

	const polyline = await setPoints(page, [[0, 0, 0], [3, 4, 0], [3, 4, 12]]);
	expect(polyline.distance).toBeCloseTo(17, 12);
	expect(polyline.edgeLabels.filter((label) => label.visible).map((label) => label.text)).toEqual(['5.00 m', '12.00 m']);

	const offset = await setPoints(page, [[500000, 500000, 0], [500003, 500004, 0]]);
	expect(offset.distance).toBeCloseTo(5, 12);
	expect(offset.edgeLabels.filter((label) => label.visible).map((label) => label.text)).toEqual(['5.00 m']);
});

test('M03 area: square, triangle and offset area with perimeter labels', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Area measurement');

	const square = await setPoints(page, [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
	expect(square.area).toBeCloseTo(100, 10);
	expect(square.areaLabel.visible).toBe(true);
	expect(square.areaLabel.text.startsWith('100.0')).toBe(true);

	const triangle = await setPoints(page, [[0, 0, 0], [4, 0, 0], [0, 3, 0]]);
	expect(triangle.area).toBeCloseTo(6, 10);

	const offset = await setPoints(page, [
		[500000, 500000, 0],
		[500010, 500000, 0],
		[500010, 500010, 0],
		[500000, 500010, 0]
	]);
	expect(offset.area).toBeCloseTo(100, 8);
});

test('M04 circle: circumcenter/radius and degenerate rejection', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Circle measurement');

	const circle = await setPoints(page, [[3, 0, 0], [0, 4, 0], [0, 0, 0]]);
	expect(circle.circle.visible).toBe(true);
	expect(circle.circle.center[0]).toBeCloseTo(1.5, 10);
	expect(circle.circle.center[1]).toBeCloseTo(2, 10);
	expect(circle.circle.center[2]).toBeCloseTo(0, 10);
	expect(circle.circle.radiusText).toBe('2.500');
	expect(circle.circle.scaleX).toBeCloseTo(2.5, 10);

	const offset = await setPoints(page, [
		[500003, 500000, 0],
		[500000, 500004, 0],
		[500000, 500000, 0]
	]);
	expect(offset.circle.center[0]).toBeCloseTo(500001.5, 8);
	expect(offset.circle.center[1]).toBeCloseTo(500002, 8);
	expect(offset.circle.radiusText).toBe('2.500');

	const degenerate = await setPoints(page, [[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
	expect(degenerate.circle.visible).toBe(false);
	expect(degenerate.circle.radiusVisible).toBe(false);
	expect(degenerate.circle.center.every((value) => Number.isFinite(value))).toBe(true);
});

test('M05 height: delta Z independent of point order', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Height measurement');

	const forward = await setPoints(page, [[0, 0, 100], [5, 5, 105]]);
	expect(forward.heightLabel).toEqual({ text: '5.00 m', visible: true });

	const reversed = await setPoints(page, [[5, 5, 105], [0, 0, 100]]);
	expect(reversed.heightLabel.text).toBe('5.00 m');

	const level = await setPoints(page, [[0, 0, 100], [5, 5, 100]]);
	expect(level.heightLabel.text).toBe('0.00 m');
});

test('M06 angle: vertex angles in degrees and zero-length guard', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Angle measurement');

	const right = await setPoints(page, [[1, 0, 0], [0, 0, 0], [0, 1, 0]]);
	expect(right.angles[1]).toBeCloseTo(90, 10);
	expect(right.angleLabels.some((label) => label.visible && label.text === '90.0°')).toBe(true);

	const acute = await setPoints(page, [[1, 0, 0], [0, 0, 0], [1, 1, 0]]);
	expect(acute.angles[1]).toBeCloseTo(45, 10);

	const straight = await setPoints(page, [[1, 0, 0], [0, 0, 0], [-1, 0, 0]]);
	expect(straight.angles[1]).toBeCloseTo(180, 10);

	const duplicate = await setPoints(page, [[1, 0, 0], [1, 0, 0], [0, 1, 0]]);
	expect(duplicate.angles[1]).toBe(0);
});

test('M07 azimuth: compass quadrants, 500000 offset north and zero-length', async ({ page }) => {
	await boot(page);
	await startMeasurement(page, 'Azimuth measurement');

	const cases: Array<{ target: [number, number, number]; text: string }> = [
		{ target: [0, 1, 0], text: '0.00°' },
		{ target: [1, 0, 0], text: '90.00°' },
		{ target: [0, -1, 0], text: '180.00°' },
		{ target: [-1, 0, 0], text: '270.00°' },
		{ target: [1, 1, 0], text: '45.00°' },
		{ target: [-1, 1, 0], text: '315.00°' }
	];
	for (const entry of cases) {
		const measured = await setPoints(page, [[0, 0, 0], entry.target]);
		expect(measured.azimuth.visible, `azimuth ${entry.target}`).toBe(true);
		expect(measured.azimuth.text, `azimuth ${entry.target}`).toBe(entry.text);
	}

	const northOffset = await setPoints(page, [[500000, 5538630, 0], [500000, 5538631, 0]]);
	expect(northOffset.azimuth.visible).toBe(true);
	expect(northOffset.azimuth.text).toBe('0.00°');

	const zeroLength = await setPoints(page, [[1, 1, 1], [1, 1, 1]]);
	expect(zeroLength.azimuth.visible).toBe(false);
});
