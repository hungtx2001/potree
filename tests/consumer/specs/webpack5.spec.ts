import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { consumerRoot, startServer, watchPage } from './helpers';

const port = 4303;
const logFile = path.join(consumerRoot, 'results', 'webpack5-404.log');
let server;

test.beforeAll(async () => {
	fs.mkdirSync(path.join(consumerRoot, 'results'), { recursive: true });
	fs.rmSync(logFile, { force: true });
	server = startServer({ root: 'dist/webpack5', port, logFile });
	await server.ready;
});
test.afterAll(async () => { await server?.close(); });

test('Webpack 5 production bundle mounts the tarball and loads the real fixture', async ({ page }, testInfo) => {
	const net = watchPage(page);
	await page.goto(server.baseUrl);
	await page.waitForFunction(() => {
		const stats = window.__consumer?.stats();
		return stats?.clouds.length === 1 && stats.pixels > 0.005;
	}, null, { timeout: 120_000 });
	const stats = await page.evaluate(() => window.__consumer.stats());
	expect(stats.clouds).toEqual(['lion']);
	expect(stats.canvases).toBe(1);
	expect(stats.pixels).toBeGreaterThan(0.005);
	expect(stats.webpack).toBe(true);
	expect(await page.evaluate(() => window.__consumer.errors)).toEqual([]);
	expect(net.consoleErrors).toEqual([]);
	expect(net.pageErrors).toEqual([]);
	expect(net.failedRequests).toEqual([]);
	expect(net.httpErrors).toEqual([]);
	expect(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').not.toContain('404');
	await page.screenshot({ path: '/tmp/potree-consumer-webpack5.png' });
	const evidence = { stats, net };
	fs.writeFileSync(path.join(consumerRoot, 'results/webpack5.json'), JSON.stringify(evidence, null, 2));
	testInfo.attach('webpack5', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
});
