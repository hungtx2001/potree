#!/usr/bin/env node
/**
 * PC hardware performance matrix for Potree2.
 *
 * Runs the scenarios that a VPS with SwiftShader cannot answer: real GPU frame
 * times across point budgets, resolutions, render modes, camera motion, clip
 * state, overlays, multi-cloud scenes, load/dispose stress and long soaks.
 *
 *   node benchmarks/matrix.mjs --label rtx2060 --suite core --repeat 3
 *   node benchmarks/matrix.mjs --suite stress --cycles 100
 *   node benchmarks/matrix.mjs --suite soak --soak-minutes 30
 *
 * Every scenario is one fresh page so a leaked renderer cannot warm the next
 * measurement. GPU sensors are sampled from nvidia-smi for the whole run; the
 * per-scenario window is sliced by timestamp.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(join(here, '..'));

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
	const index = args.indexOf(name);
	return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const label = option('--label', 'pc');
const suite = option('--suite', 'core');
const repeat = Math.max(1, Number(option('--repeat', '3')));
const cycles = Math.max(1, Number(option('--cycles', '100')));
const soakMinutes = Math.max(1, Number(option('--soak-minutes', '30')));
const port = Number(option('--port', '4176'));
const headed = flag('--headed');
const remoteDataset = option('--remote', 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_SanFrancisco_1_B23/ept.json');
const only = option('--only', null);

const LOCAL = '/pointclouds/lion_takanawa/cloud.js';
const LOCAL_LAS = '/pointclouds/lion_takanawa_las/cloud.js';

const VIEWPORTS = {
	'720p': { width: 1280, height: 720 },
	'1080p': { width: 1920, height: 1080 },
	'1440p': { width: 2560, height: 1440 },
	'2160p': { width: 3840, height: 2160 },
};

function coreScenarios() {
	const scenarios = [];
	const add = (name, params, viewport = '1080p') => scenarios.push({ name, params, viewport: VIEWPORTS[viewport] });

	add('baseline-720p', { dataset: LOCAL, budget: 1_000_000, duration: 5000 }, '720p');
	add('baseline-1080p', { dataset: LOCAL, budget: 1_000_000, duration: 5000 }, '1080p');
	add('baseline-1440p', { dataset: LOCAL, budget: 1_000_000, duration: 5000 }, '1440p');
	add('baseline-2160p', { dataset: LOCAL, budget: 1_000_000, duration: 5000 }, '2160p');

	for (const budget of [500_000, 1_000_000, 2_000_000, 3_000_000, 5_000_000, 10_000_000, 20_000_000]) {
		add(`budget-${budget}`, { dataset: LOCAL_LAS, budget, duration: 5000 });
	}

	add('timings-1080p', { dataset: LOCAL_LAS, budget: 2_000_000, duration: 5000, timings: 1 });
	add('edl-on', { dataset: LOCAL_LAS, budget: 2_000_000, edl: 1, duration: 5000 });
	add('edl-off', { dataset: LOCAL_LAS, budget: 2_000_000, edl: 0, duration: 5000 });
	add('edl-strength-1', { dataset: LOCAL_LAS, budget: 2_000_000, edl: 1, edlStrength: 1.5, duration: 3000 });

	add('size-fixed', { dataset: LOCAL_LAS, budget: 2_000_000, sizeType: 'fixed', pointSize: 1, duration: 3000 });
	add('size-attenuated', { dataset: LOCAL_LAS, budget: 2_000_000, sizeType: 'attenuated', pointSize: 1, duration: 3000 });
	add('size-adaptive', { dataset: LOCAL_LAS, budget: 2_000_000, sizeType: 'adaptive', pointSize: 1, duration: 3000 });

	for (const attribute of ['rgba', 'intensity', 'elevation', 'classification']) {
		add(`attr-${attribute}`, { dataset: LOCAL_LAS, budget: 2_000_000, attribute, duration: 3000 });
	}

	for (const motion of ['orbit', 'pan', 'zoom', 'fly']) {
		add(`motion-${motion}`, { dataset: LOCAL_LAS, budget: 2_000_000, motion, duration: 5000 });
	}

	add('clip-active', { dataset: LOCAL_LAS, budget: 2_000_000, clip: 1, duration: 3000 });
	add('tools-active', { dataset: LOCAL_LAS, budget: 2_000_000, tools: 1, duration: 3000 });
	add('multi-cloud-2', { dataset: LOCAL_LAS, budget: 2_000_000, multi: 2, duration: 3000 });
	add('multi-cloud-3', { dataset: LOCAL_LAS, budget: 2_000_000, multi: 3, duration: 3000 });

	add('remote-ept-2m', { dataset: remoteDataset, budget: 2_000_000, duration: 5000, settle: 6000 }, '1080p');
	add('remote-ept-10m', { dataset: remoteDataset, budget: 10_000_000, duration: 5000, settle: 6000 }, '1080p');

	return scenarios;
}

function stressScenarios() {
	return [
		{ name: `stress-${cycles}-local`, params: { dataset: LOCAL, cycles, budget: 1_000_000, duration: 1000, settle: 500, warmup: 200 }, viewport: VIEWPORTS['1080p'], heavy: true },
		{ name: `stress-${cycles}-las`, params: { dataset: LOCAL_LAS, cycles, budget: 1_000_000, duration: 1000, settle: 500, warmup: 200 }, viewport: VIEWPORTS['1080p'], heavy: true },
	];
}

function soakScenarios() {
	return [
		{
			name: `soak-${soakMinutes}m`,
			params: {
				dataset: LOCAL_LAS,
				mode: 'soak',
				budget: 2_000_000,
				edl: 1,
				soakDuration: soakMinutes * 60 * 1000,
				soakInterval: 30_000,
			},
			viewport: VIEWPORTS['1080p'],
		},
	];
}

function query(params) {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value === undefined || value === null || value === false) continue;
		search.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
	}
	return search.toString();
}

async function waitForServer(url, timeout = 90_000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// not up yet
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error(`Vite server did not start at ${url}`);
}

/** nvidia-smi and chrome.exe samplers; every line is "epochMs,value,value,...". */
function startSampler(command, commandArgs, onLine) {
	let child;
	try {
		child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
	} catch {
		return () => {};
	}
	let buffer = '';
	child.stdout.on('data', (chunk) => {
		buffer += chunk;
		const lines = buffer.split(/\r?\n/);
		buffer = lines.pop() ?? '';
		for (const line of lines) onLine(line.trim());
	});
	child.on('error', () => {});
	return () => {
		try {
			child.kill();
		} catch {
			// already gone
		}
	};
}

function startGpuSampler() {
	const samples = [];
	const stop = startSampler(
		'nvidia-smi',
		['--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.sm', '--format=csv,noheader,nounits', '--loop-ms=1000'],
		(line) => {
			if (!line) return;
			const values = line.split(',').map((value) => Number(value.trim()));
			if (values.some((value) => Number.isNaN(value))) return;
			samples.push({ t: Date.now(), util: values[0], memUsed: values[1], memTotal: values[2], temp: values[3], power: values[4], clock: values[5] });
		},
	);
	return { samples, stop };
}

function startRssSampler() {
	const samples = [];
	const script =
		'while ($true) { $s = (Get-Process chrome -ErrorAction SilentlyContinue | Measure-Object -Property WorkingSet64 -Sum).Sum; ' +
		'if ($s) { Write-Output ("{0},{1}" -f [int][double]::Parse((Get-Date -UFormat %s)), $s) }; Start-Sleep -Milliseconds 1000 }';
	const stop = startSampler(
		'powershell',
		['-NoProfile', '-NonInteractive', '-Command', script],
		(line) => {
			const [seconds, bytes] = line.split(',');
			if (!seconds || !bytes) return;
			samples.push({ t: Number(seconds) * 1000, rss: Number(bytes) });
		},
	);
	return { samples, stop };
}

function windowOf(samples, from, to) {
	return samples.filter((sample) => sample.t >= from - 1500 && sample.t <= to + 1500);
}

function summarize(values) {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	return {
		min: sorted[0],
		max: sorted[sorted.length - 1],
		median: sorted[Math.floor((sorted.length - 1) / 2)],
		avg: values.reduce((sum, value) => sum + value, 0) / values.length,
		count: values.length,
	};
}

function aggregate(repeats) {
	const metric = (path) => repeats.map((run) => path.reduce((value, key) => value?.[key], run.metrics));
	const numeric = (values) => values.filter((value) => typeof value === 'number' && Number.isFinite(value));
	return {
		runs: repeats.length,
		avgFps: summarize(numeric(metric(['frames', 'avgFps']))),
		p1LowFps: summarize(numeric(metric(['frames', 'p1LowFps']))),
		p50FrameMs: summarize(numeric(metric(['frames', 'medianFrameMs']))),
		p95FrameMs: summarize(numeric(metric(['frames', 'p95FrameMs']))),
		p99FrameMs: summarize(numeric(metric(['frames', 'p99FrameMs']))),
		loadMs: summarize(numeric(metric(['loadMs']))),
		firstVisibleMs: summarize(numeric(metric(['firstVisibleMs']))),
		drawCallsPerFrame: summarize(numeric(metric(['drawCalls', 'perFrame']))),
		pointsPerFrame: summarize(numeric(metric(['drawCalls', 'pointsPerFrame']))),
		visibleNodes: summarize(numeric(metric(['visibleNodes']))),
		renderedPoints: summarize(numeric(metric(['scene', 'renderedPoints']))),
		heapAfterLoad: summarize(numeric(metric(['heapAfterLoad', 'usedHeapBytes']))),
		programs: summarize(numeric(metric(['rendererCounters', 'programs']))),
		geometries: summarize(numeric(metric(['rendererCounters', 'geometries']))),
		textures: summarize(numeric(metric(['rendererCounters', 'textures']))),
		gpu: {
			util: summarize(numeric(metric(['sensors', 'gpuUtilAvg']))),
			utilMax: summarize(numeric(metric(['sensors', 'gpuUtilMax']))),
			tempMax: summarize(numeric(metric(['sensors', 'tempMax']))),
			memUsedMax: summarize(numeric(metric(['sensors', 'gpuMemMax']))),
			powerMax: summarize(numeric(metric(['sensors', 'powerMax']))),
		},
		chromeRssMax: summarize(numeric(metric(['sensors', 'chromeRssMax']))),
		heapSamples: repeats.map((run) => run.metrics.cycleHeaps ?? null).find(Boolean) ?? null,
		lastMetrics: repeats[repeats.length - 1].metrics,
	};
}

const format = (value, digits = 1) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : 'n/a');
const mb = (value) => (typeof value === 'number' && Number.isFinite(value) ? `${(value / 1024 / 1024).toFixed(1)} MB` : 'n/a');

function htmlReport(result) {
	const rows = result.scenarios
		.map((scenario) => {
			const m = scenario.aggregate;
			const params = Object.entries(scenario.params)
				.map(([key, value]) => `${key}=${value}`)
				.join(' ');
			return `<tr><td><code>${scenario.name}</code></td><td class="cfg">${params}</td>
<td>${format(m.avgFps?.median)} <span class="dim">(${format(m.avgFps?.min)}–${format(m.avgFps?.max)})</span></td>
<td>${format(m.p1LowFps?.median)}</td>
<td>${format(m.p50FrameMs?.median, 2)}</td>
<td>${format(m.p95FrameMs?.median, 2)}</td>
<td>${format(m.p99FrameMs?.median, 2)}</td>
<td>${format(m.drawCallsPerFrame?.median, 0)}</td>
<td>${format(m.pointsPerFrame?.median, 0)}</td>
<td>${format(m.visibleNodes?.median, 0)}</td>
<td>${format(m.loadMs?.median, 0)}</td>
<td>${format(m.firstVisibleMs?.median, 0)}</td>
<td>${mb(m.heapAfterLoad?.median)}</td>
<td>${format(m.gpu?.util?.median, 0)}%</td>
<td>${format(m.gpu?.tempMax?.max, 0)}°C</td>
<td>${mb(m.gpu?.memUsedMax?.max)}</td>
<td>${scenario.screenshots?.length ? `<a href="${scenario.screenshots[0]}">png</a>` : '—'}</td></tr>`;
		})
		.join('');
	return `<!doctype html><meta charset="utf-8"><title>Potree2 PC matrix — ${result.label}</title>
<style>
body{font:13px/1.45 system-ui,sans-serif;margin:2rem;background:#0f1720;color:#e6edf3}
table{border-collapse:collapse;margin:1rem 0;font-variant-numeric:tabular-nums}
td,th{border:1px solid #30404d;padding:.3rem .5rem;text-align:left;vertical-align:top}
th{background:#182530;position:sticky;top:0}
code{background:#182530;padding:.05rem .25rem} .dim{color:#8b98a5} .cfg{max-width:22rem;word-break:break-word;font-size:11px;color:#9fb0bf}
h1,h2{font-weight:600} .ok{color:#3fb950} .bad{color:#ff7b72}
</style>
<h1>Potree2 PC performance matrix — ${result.label}</h1>
<p>Commit <code>${result.commit}</code> · ${result.startedAt} · ${result.environment.platform}/${result.environment.arch} ·
Chromium ${result.environment.browserVersion} · Node ${result.environment.node}</p>
<p>Renderer <code>${result.environment.renderer?.renderer ?? 'n/a'}</code> ·
<span class="${result.environment.renderer?.hardwareAccelerated ? 'ok' : 'bad'}">${result.environment.renderer?.hardwareAccelerated ? 'HARDWARE' : 'SOFTWARE'}</span> ·
GPU timer query: <code>${result.environment.renderer?.gpuTimerQuery ? 'available' : 'NOT_SUPPORTED'}</code></p>
<table><tr><th>Scenario</th><th>Config</th><th>avg FPS (min–max)</th><th>1% low</th><th>p50 ms</th><th>p95 ms</th><th>p99 ms</th>
<th>draw/frame</th><th>points/frame</th><th>nodes</th><th>load ms</th><th>first vis ms</th><th>heap</th><th>GPU util</th><th>GPU temp</th><th>GPU mem (system)</th><th>shot</th></tr>
${rows}</table>
<p class="dim">Per-scenario values are medians of ${result.repeat} repeats; min–max shows run-to-run spread.
Draw calls and points are counted on the WebGL context (Potree issues raw GL draws).
GPU memory is the system-wide nvidia-smi figure, not per-process WebGL memory.</p>
<h2>Raw</h2><pre>${JSON.stringify(result.scenarios.map((s) => ({ name: s.name, params: s.params, aggregate: s.aggregate, errors: s.errors })), null, 2)}</pre>`;
}

async function main() {
	const require = createRequire(import.meta.url);
	const viteRoot = dirname(require.resolve('vite/package.json'));
	const viteCli = join(viteRoot, 'bin', 'vite.js');
	if (!existsSync(viteCli)) throw new Error('Vite is not installed; run npm ci first.');

	const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	const commit = (await new Promise((resolveCommit) => {
		const child = spawn('git', ['rev-parse', 'HEAD'], { cwd: root });
		let out = '';
		child.stdout.on('data', (chunk) => (out += chunk));
		child.on('close', () => resolveCommit(out.trim()));
		child.on('error', () => resolveCommit('unknown'));
	})) || 'unknown';

	const outDir = join(here, 'results', `matrix-${version}-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
	await mkdir(outDir, { recursive: true });

	const vite = spawn(process.execPath, [viteCli, '--config', 'tests/browser/vite.config.ts', '--port', String(port), '--strictPort'], {
		cwd: root,
		stdio: ['ignore', 'pipe', 'pipe'],
		detached: process.platform !== 'win32',
	});
	let viteLog = '';
	vite.stdout.on('data', (chunk) => (viteLog += chunk));
	vite.stderr.on('data', (chunk) => (viteLog += chunk));

	const allScenarios = suite === 'stress' ? stressScenarios() : suite === 'soak' ? soakScenarios() : coreScenarios();
	const scenarios = only ? allScenarios.filter((scenario) => scenario.name.includes(only)) : allScenarios;
	// Uncapped frames: the panel reports 143 Hz, so a vsync-locked rAF would
	// quantise every frame at ~6.9 ms and hide all GPU headroom.
	const browserArgs = [
		'--enable-precise-memory-info',
		'--ignore-gpu-blocklist',
		'--js-flags=--expose-gc',
		'--enable-gpu-rasterization',
		'--disable-frame-rate-limit',
		'--disable-gpu-vsync',
	];
	const gpu = startGpuSampler();
	const rss = startRssSampler();
	let browser;
	const result = {
		label,
		version,
		suite,
		commit,
		repeat,
		startedAt: new Date().toISOString(),
		environment: {
			platform: process.platform,
			arch: process.arch,
			node: process.version,
			browserVersion: null,
			renderer: null,
			sensors: { gpu: 'nvidia-smi --loop-ms=1000', chromeRss: 'sum of chrome.exe WorkingSet64' },
		},
		scenarios: [],
	};
	try {
		await waitForServer(`http://127.0.0.1:${port}/benchmark.html`);
		browser = await chromium.launch({ channel: 'chromium', headless: !headed, args: browserArgs });
		result.environment.browserVersion = browser.version();

		for (const scenario of scenarios) {
			const runs = [];
			const screenshots = [];
			const params = { ...scenario.params };
			if (scenario.heavy) {
				params.duration = Math.min(params.duration, 1500);
			}
			// A soak is a single long run: repeating it would triple the wall clock.
			const iterations = scenario.heavy || scenario.name.startsWith('soak') ? 1 : repeat;
			for (let index = 0; index < iterations; index += 1) {
				const from = Date.now();
				const page = await browser.newPage({ viewport: scenario.viewport, deviceScaleFactor: 1 });
				const consoleErrors = [];
				page.on('console', (message) => {
					if (message.type() === 'error') consoleErrors.push(message.text());
				});
				page.on('pageerror', (error) => consoleErrors.push(error.message));
				const url = `http://127.0.0.1:${port}/benchmark.html?${query(params)}`;
				const timeout = scenario.name.startsWith('soak')
					? soakMinutes * 60 * 1000 + 180_000
					: 300_000 + (params.cycles ?? 0) * 4_000;
				await page.goto(url);
				if (scenario.name.startsWith('soak')) {
					// A 30-60 minute page cannot rely on one wait: poll it, keep a
					// progressive sample log on disk, and stop on the deadline.
					const deadline = Date.now() + timeout;
					const progressFile = join(outDir, `${scenario.name}.progress.jsonl`);
					let finished = false;
					while (Date.now() < deadline) {
						const snapshot = await page.evaluate(() => ({
							done: window.__benchmark?.done === true,
							stage: window.__benchmark?.stage,
							samples: window.__benchmark?.metrics?.samples ?? [],
						}));
						// Full sample series on disk: a page reload mid-soak must not
						// destroy half an hour of memory evidence.
						appendFile(progressFile, `${JSON.stringify({ at: new Date().toISOString(), done: snapshot.done, stage: snapshot.stage, samples: snapshot.samples })}\n`).catch(() => {});
						if (snapshot.done) {
							finished = true;
							break;
						}
						await new Promise((resolveWait) => setTimeout(resolveWait, 5000));
					}
					if (!finished) throw new Error(`${scenario.name} did not finish within ${timeout} ms (stage ${await page.evaluate(() => window.__benchmark?.stage)})`);
				} else {
					await page.waitForFunction(() => window.__benchmark?.done === true, null, { timeout });
				}
				const state = await page.evaluate(() => window.__benchmark);
				const screenshotPath = join(outDir, `${scenario.name}${iterations > 1 ? `-r${index + 1}` : ''}.png`);
				await page.screenshot({ path: screenshotPath }).catch(() => {});
				screenshots.push(`${scenario.name}${iterations > 1 ? `-r${index + 1}` : ''}.png`);
				const to = Date.now();
				const gpuWindow = windowOf(gpu.samples, from, to);
				const rssWindow = windowOf(rss.samples, from, to);
				const metrics = state.metrics ?? {};
				metrics.sensors = {
					gpuUtilAvg: gpuWindow.length ? gpuWindow.reduce((sum, s) => sum + s.util, 0) / gpuWindow.length : null,
					gpuUtilMax: gpuWindow.length ? Math.max(...gpuWindow.map((s) => s.util)) : null,
					tempMax: gpuWindow.length ? Math.max(...gpuWindow.map((s) => s.temp)) : null,
					gpuMemMax: gpuWindow.length ? Math.max(...gpuWindow.map((s) => s.memUsed)) : null,
					powerMax: gpuWindow.length ? Math.max(...gpuWindow.map((s) => s.power)) : null,
					chromeRssMax: rssWindow.length ? Math.max(...rssWindow.map((s) => s.rss)) : null,
					samples: gpuWindow.length,
				};
				runs.push({
					metrics,
					errors: [...(state.errors ?? []), ...consoleErrors],
					stage: state.stage,
					startedAt: new Date(from).toISOString(),
					durationMs: to - from,
				});
				// Uncapped rendering can keep the renderer saturated; a close that
				// waits for it must not stall the whole matrix.
				await Promise.race([page.close(), new Promise((resolveWait) => setTimeout(resolveWait, 30_000))]);
				process.stdout.write(`  ${scenario.name} [${index + 1}/${iterations}] avgFps=${format(metrics.frames?.avgFps)} errors=${runs[runs.length - 1].errors.length}\n`);
			}
			const scenarioResult = {
				name: scenario.name,
				params,
				viewport: scenario.viewport,
				screenshots,
				errors: runs.flatMap((run) => run.errors),
				runs,
				aggregate: aggregate(runs),
			};
			result.scenarios.push(scenarioResult);
			const first = runs[0]?.metrics?.renderer;
			if (first && !result.environment.renderer) result.environment.renderer = first;
			if (first && !first.hardwareAccelerated) {
				console.error(`FAIL: ${scenario.name} ran on a software renderer (${first.renderer})`);
				process.exitCode = 2;
				break;
			}
			const failed = runs.find((run) => run.errors.length > 0);
			if (failed) {
				console.error(`FAIL: ${scenario.name} reported errors: ${failed.errors.join(' | ')}`);
				process.exitCode = 1;
			}
		}

		const base = join(outDir, 'matrix');
		await writeFile(`${base}.json`, JSON.stringify(result, null, 2));
		await writeFile(`${base}.html`, htmlReport(result));
		console.log(`\nmatrix: ${base}.json\nreport: ${base}.html\nscreenshots: ${outDir}`);
	} catch (error) {
		console.error(error);
		console.error(viteLog.split('\n').slice(-25).join('\n'));
		process.exitCode = 1;
	} finally {
		gpu.stop();
		rss.stop();
		await browser?.close().catch(() => {});
		if (process.platform === 'win32') vite.kill('SIGTERM');
		else {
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
