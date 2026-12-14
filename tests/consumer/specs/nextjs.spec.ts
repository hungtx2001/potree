import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { consumerRoot, startServer, watchPage } from './helpers';

const port = 4304;
const logFile = path.join(consumerRoot, 'results', 'nextjs-404.log');
const outDir = path.join(consumerRoot, 'apps/nextjs/out');
let server;

test.beforeAll(async () => {
	if (!fs.existsSync(path.join(outDir, 'index.html'))) throw new Error('Next.js export missing; run npm run build:next');
	fs.mkdirSync(path.join(consumerRoot, 'results'), { recursive: true });
	fs.rmSync(logFile, { force: true });
	server = startServer({ root: path.relative(consumerRoot, outDir), port, logFile });
	await server.ready;
});
test.afterAll(async () => { await server?.close(); });

test('Next.js static export uses client-only dynamic mount without SSR window/worker failure', async ({ page }, testInfo) => {
	const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
	expect(html).not.toContain('window is not defined');
	expect(html).not.toContain('Worker is not defined');
	expect(html).toContain('loading client-only viewer');

	const net = watchPage(page);
	await page.goto(server.baseUrl);
	await page.waitForFunction(() => window.__nextConsumer?.stats().pixels > 0.005, null, { timeout: 120_000 });
	const stats = await page.evaluate(() => window.__nextConsumer.stats());
	expect(stats.clouds).toEqual(['lion']);
	expect(stats.canvases).toBe(1);
	expect(stats.pixels).toBeGreaterThan(0.005);

	const roundtrip = await page.evaluate(() => window.__nextConsumer.saveLoad());
	expect(roundtrip.emptied).toBe(0);
	expect(roundtrip.restored).toBe(1);
	expect(await page.evaluate(() => window.__nextConsumer.useTool())).toBe('started');
	expect(await page.evaluate(() => window.__nextConsumer.errors)).toEqual([]);
	expect(net.consoleErrors).toEqual([]);
	expect(net.pageErrors).toEqual([]);
	expect(net.failedRequests).toEqual([]);
	expect(net.httpErrors).toEqual([]);
	expect(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '').not.toContain('404');

	await page.screenshot({ path: '/tmp/potree-consumer-nextjs.png' });
	const evidence = { stats, roundtrip, net };
	fs.writeFileSync(path.join(consumerRoot, 'results/nextjs.json'), JSON.stringify(evidence, null, 2));
	testInfo.attach('nextjs', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
});
