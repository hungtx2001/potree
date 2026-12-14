import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { consumerRoot, startServer, watchPage } from './helpers';

const port = 4305;
const logFile = path.join(consumerRoot, 'results', 'subpath-404.log');
let server;

test.beforeAll(async () => {
	fs.mkdirSync(path.join(consumerRoot, 'results'), { recursive: true });
	fs.rmSync(logFile, { force: true });
	server = startServer({
		root: 'dist/subpath',
		port,
		base: '/deploy/sub/app/',
		resourceBase: '/custom/potree-resources',
		logFile,
	});
	await server.ready;
});
test.afterAll(async () => { await server?.close(); });

test('Subpath deployment with a custom runtime.setResourcePath base loads app, assets and fixture', async ({ page }, testInfo) => {
	const net = watchPage(page);
	await page.goto(server.baseUrl);
	await page.waitForFunction(() => window.__consumerReady === true, null, { timeout: 120_000 });
	const stats = await page.evaluate(() => window.__consumer.stats());
	expect(stats.resourcePath).toBe('/custom/potree-resources');
	expect(stats.clouds).toEqual(['lion']);
	expect(stats.canvases).toBe(1);
	expect(stats.pixels).toBeGreaterThan(0.005);
	expect(stats.assets.length).toBeGreaterThan(0);
	expect(stats.assets.some((url) => url.includes('/deploy/sub/app/'))).toBe(true);
	expect(stats.assets.some((url) => url.includes('/custom/potree-resources/'))).toBe(true);
	expect(await page.evaluate(() => window.__consumer.errors)).toEqual([]);
	expect(net.consoleErrors).toEqual([]);
	expect(net.pageErrors).toEqual([]);
	expect(net.failedRequests).toEqual([]);
	expect(net.httpErrors).toEqual([]);
	expect(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').not.toContain('404');
	await page.screenshot({ path: '/tmp/potree-consumer-subpath.png' });
	const evidence = { stats, net };
	fs.writeFileSync(path.join(consumerRoot, 'results/subpath.json'), JSON.stringify(evidence, null, 2));
	testInfo.attach('subpath', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
});
