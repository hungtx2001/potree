// Runs the legacy (feature/webodm-sync) benchmark page against a static server
// rooted at /tmp/potree-legacy, using the same Chromium + SwiftShader flags as
// benchmarks/run.mjs in the modern tree.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';

const require = createRequire('/home/ubuntu/dev/potree/package.json');
const { chromium } = require('playwright');

const root = '/tmp/potree-legacy';
const port = Number(process.argv[2] || 8099);
const cycles = Number(process.argv[3] || 3);
const label = process.argv[4] || 'legacy-webodm-sync';
const outDir = '/tmp/legacy-benchmark-results';

async function waitForServer(url, timeout = 20_000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		try { const r = await fetch(url); if (r.ok) return; } catch {}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error(`server not ready: ${url}`);
}

const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
	cwd: root, stdio: 'ignore', detached: true,
});

let browser;
let exitCode = 0;
try {
	await waitForServer(`http://127.0.0.1:${port}/examples/legacy-benchmark.html`);
	const args = [
		'--enable-precise-memory-info',
		'--ignore-gpu-blocklist',
		'--use-gl=angle',
		'--use-angle=swiftshader',
		'--enable-unsafe-swiftshader',
		'--js-flags=--expose-gc',
	];
	browser = await chromium.launch({ channel: 'chromium', args });
	const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
	const consoleErrors = [];
	page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text())) consoleErrors.push(m.text()); });
	page.on('pageerror', (e) => consoleErrors.push(e.message));
	page.on('response', (r) => { if (r.status() >= 400) console.error('HTTP', r.status(), r.url()); });
	const url = `http://127.0.0.1:${port}/examples/legacy-benchmark.html?cycles=${cycles}`;
	await page.goto(url);
	await page.waitForFunction(() => window.__benchmark?.done === true, null, { timeout: 600_000 });
	const state = await page.evaluate(() => window.__benchmark);
	const result = {
		label,
		version: '1.8.0',
		dataset: state.dataset,
		startedAt: new Date().toISOString(),
		passed: state.errors.length === 0 && consoleErrors.length === 0,
		errors: [...state.errors, ...consoleErrors],
		metrics: state.metrics,
		environment: {
			platform: process.platform,
			arch: process.arch,
			node: process.version,
			browserVersion: browser.version(),
			requireGpu: false,
		},
	};
	await mkdir(outDir, { recursive: true });
	const base = `${outDir}/${label}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
	await writeFile(`${base}.json`, JSON.stringify(result, null, 2));
	console.log(JSON.stringify({ json: `${base}.json`, passed: result.passed, errors: result.errors, metrics: result.metrics }, null, 2));
	if (!result.passed) exitCode = 1;
} catch (error) {
	console.error(error);
	exitCode = 1;
} finally {
	await browser?.close().catch(() => {});
	try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); }
}
process.exit(exitCode);
