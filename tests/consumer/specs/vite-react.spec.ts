import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { consumerRoot, startServer, watchPage } from './helpers';

const port = 4302;
const logFile = path.join(consumerRoot, 'results', 'vite-react-404.log');
let server;

test.beforeAll(async () => {
	fs.mkdirSync(path.join(consumerRoot, 'results'), { recursive: true });
	fs.rmSync(logFile, { force: true });
	server = startServer({ root: 'dist/vite-react', port, logFile });
	await server.ready;
});
test.afterAll(async () => { await server?.close(); });

test('Vite React consumer mounts/unmounts, routes, resizes, uses toolbar and round-trips a project', async ({ page }, testInfo) => {
	const net = watchPage(page);
	await page.goto(server.baseUrl);
	await page.waitForFunction(async () => (await window.__reactConsumer?.stats())?.clouds?.length === 1, null, { timeout: 120_000 });

	const first = await page.evaluate(() => window.__reactConsumer.stats());
	expect(first.route).toBe('first');
	expect(first.clouds).toEqual(['lion']);
	expect(first.canvases).toBe(1);
	expect(first.pixels).toBeGreaterThan(0.005);
	expect(first.listeners.document.keydown ?? 0).toBe(1);

	await page.evaluate(() => window.__reactConsumer.setRoute('second'));
	await page.waitForFunction(async () => {
		const stats = await window.__reactConsumer.stats();
		return stats.route === 'second' && stats.clouds[0] === 'lion_las' && stats.pixels > 0.005;
	}, null, { timeout: 120_000 });
	const second = await page.evaluate(() => window.__reactConsumer.stats());
	expect(second.canvases).toBe(1);

	const resized = await page.evaluate(() => window.__reactConsumer.resize(700, 420));
	expect(resized.width).toBeGreaterThan(600);
	expect(resized.height).toBeGreaterThan(350);

	// Real toolbar buttons: Display group changes the shading attribute.
	await page.locator('button[aria-label="Display"]').click();
	await page.locator('button[aria-label="Elevation colours"]').click();
	const attribute = await page.evaluate(async () => {
		const viewer = await window.__reactConsumer.viewer();
		return viewer.scene.pointclouds[0].material.activeAttributeName;
	});
	expect(attribute).toBe('elevation');

	// Measurements group, then Distance item.
	await page.locator('button[aria-label="Measurements"]').click();
	await page.locator('button[aria-label="Distance measurement"]').click();
	const measurementCount = await page.evaluate(async () => {
		const viewer = await window.__reactConsumer.viewer();
		return viewer.scene.measurements.length;
	});
	expect(measurementCount).toBeGreaterThan(0);
	await page.keyboard.press('Escape');

	const roundtrip = await page.evaluate(() => window.__reactConsumer.saveLoadRoundtrip());
	expect(roundtrip.emptied).toBe(0);
	expect(roundtrip.restored).toBe(1);
	expect(roundtrip.urls).toContain('/pointclouds/lion_takanawa_las/cloud.js');

	await page.evaluate(() => window.__reactConsumer.setRoute('blank'));
	await page.waitForFunction(() => document.querySelectorAll('canvas').length === 0, null, { timeout: 30_000 });
	const unmounted = await page.evaluate(() => window.__reactConsumer.listenerSnapshot());
	expect(unmounted.document.keydown ?? 0).toBe(0);

	await page.evaluate(() => window.__reactConsumer.setRoute('first'));
	await page.waitForFunction(async () => {
		const stats = await window.__reactConsumer.stats();
		return stats.clouds[0] === 'lion' && document.querySelectorAll('canvas').length === 1;
	}, null, { timeout: 120_000 });
	const remounted = await page.evaluate(() => window.__reactConsumer.stats());
	expect(remounted.canvases).toBe(1);
	expect(remounted.pixels).toBeGreaterThan(0.005);

	expect(await page.evaluate(() => window.__reactConsumer.errors)).toEqual([]);
	expect(net.consoleErrors).toEqual([]);
	expect(net.pageErrors).toEqual([]);
	expect(net.failedRequests).toEqual([]);
	expect(net.httpErrors).toEqual([]);
	expect(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').not.toContain('404');

	await page.screenshot({ path: '/tmp/potree-consumer-vite-react.png' });
	const evidence = { first, second, resized, attribute, measurementCount, roundtrip, unmounted, remounted, net };
	fs.writeFileSync(path.join(consumerRoot, 'results/vite-react.json'), JSON.stringify(evidence, null, 2));
	testInfo.attach('vite-react', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
});
