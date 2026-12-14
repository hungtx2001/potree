#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(join(here, '..'));
const resultsDir = join(here, 'results');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
	const index = args.indexOf(name);
	return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const requireGpu = flag('--require-gpu');
const label = option('--label', process.env.POTREE_BENCH_LABEL || 'local');
const cycles = Math.max(1, Number(option('--cycles', '3')));
const comparePath = option('--compare', null);
const port = Number(option('--port', '4175'));
const timeoutMs = Number(option('--timeout', '600000'));

async function waitForServer(url, timeout = 60_000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// server not up yet
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error(`Vite server did not start at ${url}`);
}

function formatBytes(value) {
	if (value == null) return 'n/a';
	if (value < 1024) return `${value} B`;
	if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
	return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

function htmlReport(result, comparison) {
	const metricRows = [
		['Viewer init', `${result.metrics.viewerInitMs?.toFixed(1) ?? 'n/a'} ms`],
		['Load promise', `${result.metrics.loadMs?.toFixed(1) ?? 'n/a'} ms`],
		['First visible points', `${result.metrics.firstVisibleMs?.toFixed(1) ?? 'n/a'} ms`],
		['Average FPS', result.metrics.frames?.avgFps?.toFixed(1) ?? 'n/a'],
		['1% low FPS', result.metrics.frames?.p1LowFps?.toFixed(1) ?? 'n/a'],
		['p95 frame time', `${result.metrics.frames?.p95FrameMs?.toFixed(2) ?? 'n/a'} ms`],
		['Initial visible points', result.metrics.initialPoints ?? 'n/a'],
		['Visible nodes', result.metrics.buffers ?? 'n/a'],
		['Renderer memory', result.metrics.sceneMemory ? JSON.stringify(result.metrics.sceneMemory) : 'n/a'],
		['Heap before load', formatBytes(result.metrics.heapBeforeLoad?.usedHeapBytes)],
		['Heap after load', formatBytes(result.metrics.heapAfterLoad?.usedHeapBytes)],
		['Heap after destroy', formatBytes(result.metrics.heapAfterDestroy?.usedHeapBytes)],
		['Canvases after destroy', result.metrics.canvasAfterDestroy ?? 'n/a'],
	];
	const renderer = result.metrics.renderer || {};
	const cycleRows = (result.metrics.cycleHeaps || [])
		.map((cycle) => `<tr><td>${cycle.index + 1}</td><td>${cycle.loadMs?.toFixed(1)} ms</td><td>${formatBytes(cycle.heap?.usedHeapBytes)}</td></tr>`)
		.join('');
	const comparisonRows = (comparison || [])
		.map((row) => `<tr><td>${row.name}</td><td>${row.value ?? ''}</td><td>${row.previous ?? ''}</td><td>${row.delta ?? ''}</td></tr>`)
		.join('');
	return `<!doctype html>
<meta charset="utf-8">
<title>Potree2 benchmark — ${result.label}</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:2rem;background:#0f1720;color:#e6edf3}
table{border-collapse:collapse;margin:1rem 0}td,th{border:1px solid #30404d;padding:.35rem .6rem;text-align:left}
th{background:#182530}h1,h2{font-weight:600}code{background:#182530;padding:.1rem .25rem}
.bad{color:#ff7b72}.ok{color:#3fb950}
</style>
<h1>Potree2 benchmark — ${result.label}</h1>
<p>Dataset <code>${result.dataset}</code> · ${new Date(result.startedAt).toISOString()} · ${result.environment.platform} · Chromium ${result.environment.browserVersion}</p>
<h2>GPU</h2>
<p>Vendor: <code>${renderer.vendor || 'n/a'}</code><br>Renderer: <code>${renderer.renderer || 'n/a'}</code><br>
Acceleration: <span class="${renderer.hardwareAccelerated ? 'ok' : 'bad'}">${renderer.hardwareAccelerated ? 'HARDWARE' : 'SOFTWARE / SwiftShader'}</span>
${renderer.hardwareAccelerated ? '' : '<br><strong>GPU metrics are NOT representative; mark PENDING_PC_VERIFICATION.</strong>'}</p>
<h2>Metrics</h2>
<table><tr><th>Metric</th><th>Value</th></tr>${metricRows.map(([name, value]) => `<tr><td>${name}</td><td>${value}</td></tr>`).join('')}</table>
<h2>Load/dispose cycles</h2>
<table><tr><th>Cycle</th><th>Load</th><th>Heap after</th></tr>${cycleRows}</table>
${comparison ? `<h2>Comparison</h2><table><tr><th>Metric</th><th>Current</th><th>Previous</th><th>Delta</th></tr>${comparisonRows}</table>` : ''}
<h2>Raw</h2><pre>${JSON.stringify(result, null, 2)}</pre>`;
}

async function compareTo(previousPath, current) {
	if (!previousPath) return null;
	const previous = JSON.parse(await readFile(resolve(previousPath), 'utf8'));
	const rows = [
		['avgFps', current.metrics.frames?.avgFps, previous.metrics.frames?.avgFps],
		['p1LowFps', current.metrics.frames?.p1LowFps, previous.metrics.frames?.p1LowFps],
		['loadMs', current.metrics.loadMs, previous.metrics.loadMs],
		['firstVisibleMs', current.metrics.firstVisibleMs, previous.metrics.firstVisibleMs],
		['heapAfterLoad', current.metrics.heapAfterLoad?.usedHeapBytes, previous.metrics.heapAfterLoad?.usedHeapBytes],
	];
	return rows.map(([name, value, prior]) => {
		const delta = typeof value === 'number' && typeof prior === 'number' ? value - prior : null;
		return {
			name,
			value: typeof value === 'number' ? value.toFixed(2) : 'n/a',
			previous: typeof prior === 'number' ? prior.toFixed(2) : 'n/a',
			delta: delta == null ? 'n/a' : `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}`,
		};
	});
}

async function main() {
	await mkdir(resultsDir, { recursive: true });
	const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	// Run Vite's JavaScript entry with the current Node binary: Windows has no
	// executable `npx` (only npx.cmd) and a shell wrapper would break process cleanup.
	// vite 5 does not export its bin path, so derive it from the package root.
	const require = createRequire(import.meta.url);
	const viteRoot = dirname(require.resolve('vite/package.json'));
	const viteCli = join(viteRoot, 'bin', 'vite.js');
	if (!existsSync(viteCli)) {
		throw new Error(`Vite CLI not found at ${viteCli}; run npm ci first.`);
	}
	const vite = spawn(
		process.execPath,
		[viteCli, '--config', 'tests/browser/vite.config.ts', '--port', String(port), '--strictPort'],
		{ cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' },
	);
	let viteLog = '';
	vite.stdout.on('data', (chunk) => { viteLog += chunk; });
	vite.stderr.on('data', (chunk) => { viteLog += chunk; });
	let viteStartupError = null;
	vite.on('error', (error) => { viteStartupError = error; });

	// Same flags as benchmarks/matrix.mjs and benchmarks/legacy.mjs: an uncapped
// frame loop, otherwise rAF is vsync-capped and FPS cannot be compared.
const browserArgs = [
	'--enable-precise-memory-info',
	'--ignore-gpu-blocklist',
	'--enable-gpu-rasterization',
	'--disable-frame-rate-limit',
	'--disable-gpu-vsync',
];
	if (!requireGpu) {
		browserArgs.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
	}
	let browser;
	try {
		const startupExit = new Promise((_, reject) => {
			vite.once('exit', (code) => reject(new Error(`Vite exited during startup (code ${code})`)));
		});
		startupExit.catch(() => {});
		await Promise.race([waitForServer(`http://127.0.0.1:${port}/benchmark.html`), startupExit]);
		if (viteStartupError) throw viteStartupError;
		browser = await chromium.launch({ channel: 'chromium', args: [...browserArgs, '--js-flags=--expose-gc'] });
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const consoleErrors = [];
		page.on('console', (message) => {
			if (message.type() === 'error') consoleErrors.push(message.text());
		});
		page.on('pageerror', (error) => consoleErrors.push(error.message));
		await page.goto(`http://127.0.0.1:${port}/benchmark.html?cycles=${cycles}`);
		await page.waitForFunction(() => window.__benchmark?.done === true, null, { timeout: timeoutMs });
		const state = await page.evaluate(() => window.__benchmark);
		const result = {
			label,
			version,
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
				requireGpu,
			},
		};
		const comparison = await compareTo(comparePath, result);
		const stamp = new Date().toISOString().replace(/[:.]/g, '-');
		const base = join(resultsDir, `${version}-${label}-${stamp}`);
		await writeFile(`${base}.json`, JSON.stringify(result, null, 2));
		await writeFile(`${base}.html`, htmlReport(result, comparison));
		console.log(JSON.stringify({ json: `${base}.json`, html: `${base}.html`, passed: result.passed, metrics: result.metrics }, null, 2));

		if (!result.passed) {
			process.exitCode = 1;
		}
		if (requireGpu && !result.metrics.renderer?.hardwareAccelerated) {
			console.error('FAIL: --require-gpu was set but the browser is not hardware accelerated (SwiftShader/software renderer).');
			process.exitCode = 2;
		}
	} catch (error) {
		console.error(error);
		console.error(viteLog.split('\n').slice(-20).join('\n'));
		process.exitCode = 1;
	} finally {
		await browser?.close().catch(() => {});
		if (process.platform === 'win32') {
			vite.kill('SIGTERM');
		} else {
			try {
				process.kill(-vite.pid, 'SIGTERM');
			} catch {
				vite.kill('SIGTERM');
			}
		}
	}
}

await main();
process.exit(process.exitCode ?? 0);
