import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { consumerRoot, startServer, watchPage } from './helpers';

const port = 4301;
const logFile = path.join(consumerRoot, 'results', 'vite-vanilla-404.log');
let server;

test.beforeAll(async () => {
	fs.mkdirSync(path.join(consumerRoot, 'results'), { recursive: true });
	fs.rmSync(logFile, { force: true });
	server = startServer({ root: 'dist/vite-vanilla', port, logFile });
	await server.ready;
});
test.afterAll(async () => { await server?.close(); });

test('Vite vanilla consumer mounts tarball, loads real fixture, switches scenes and round-trips a project', async ({ page }, testInfo) => {
	const net = watchPage(page);
	await page.goto(server.baseUrl);
	await page.waitForFunction(() => window.__consumer?.ready === true, null, { timeout: 120_000 });

	const initial = await page.evaluate(() => window.__consumer.stats());
	expect(initial.clouds).toEqual(['lion']);
	expect(initial.canvases).toBe(1);
	expect(initial.pixels).toBeGreaterThan(0.005);

	const second = await page.evaluate(() => window.__consumer.addSecondCloud());
	expect(second.clouds.sort()).toEqual(['lion', 'lion_las']);
	expect(second.pixels).toBeGreaterThan(0.005);

	const switched = await page.evaluate(() => window.__consumer.switchScene());
	expect(switched.clouds).toEqual(['lion_las']);
	expect(switched.canvases).toBe(1);
	expect(switched.pixels).toBeGreaterThan(0.005);

	const resized = await page.evaluate(() => window.__consumer.resize(640, 360));
	expect(resized.rendererSize[0]).toBeGreaterThan(600);
	expect(resized.rendererSize[1]).toBeGreaterThan(300);

	const tools = [];
	for (const type of ['distance', 'area', 'height']) {
		tools.push(await page.evaluate((kind) => window.__consumer.startTool(kind), type));
	}
	expect(tools.map((tool) => tool.name)).toEqual(['Distance', 'Area', 'Height']);
	for (const tool of tools) {
		expect(tool.sceneMeasurements).toBeGreaterThan(0);
		expect(tool.markers).toBeGreaterThan(0);
	}
	const cancelled = await page.evaluate(() => window.__consumer.cancelTool());
	expect(cancelled).toBe(0);

	const roundtrip = await page.evaluate(() => window.__consumer.saveLoadRoundtrip());
	expect(roundtrip.type).toBe('Potree');
	expect(roundtrip.savedUrls).toContain('/pointclouds/lion_takanawa_las/cloud.js');
	expect(roundtrip.emptied).toBe(0);
	expect(roundtrip.restored).toBe(1);

	const lifecycle = await page.evaluate(() => window.__consumer.destroyAndReinit());
	expect(lifecycle.afterDestroy.canvases).toBe(0);
	expect(lifecycle.afterDestroy.listeners.document.keydown ?? 0).toBe(0);
	expect(lifecycle.afterReinit.clouds).toEqual(['lion']);
	expect(lifecycle.afterReinit.canvases).toBe(1);
	expect(lifecycle.afterReinit.pixels).toBeGreaterThan(0.005);

	const appErrors = await page.evaluate(() => window.__consumer.errors);
	expect(appErrors).toEqual([]);
	expect(net.consoleErrors).toEqual([]);
	expect(net.pageErrors).toEqual([]);
	expect(net.failedRequests).toEqual([]);
	expect(net.httpErrors).toEqual([]);
	expect(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').not.toContain('404');

	await page.screenshot({ path: '/tmp/potree-consumer-vite-vanilla.png' });
	const evidence = { initial, second, switched, resized, tools, roundtrip, lifecycle, listeners: lifecycle, net };
	fs.writeFileSync(path.join(consumerRoot, 'results/vite-vanilla.json'), JSON.stringify(evidence, null, 2));
	testInfo.attach('vite-vanilla', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
});
