#!/usr/bin/env node
/**
 * Hardware visual acceptance for Potree2.
 *
 * Renders the same cloud in different modes on a real GPU, measures the
 * framebuffer (coverage, colour variety, luminance, hash) and asserts the modes
 * actually differ. Canvas presence or a clean console is not treated as proof:
 * every assertion compares measured pixels.
 *
 *   node benchmarks/visual.mjs --label rtx2060
 *
 * Aesthetic judgement (EDL look, colour pleasing) stays the user's manual
 * review; the JSON lists exactly which frames to look at.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(join(here, '..'));
const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(name);
	return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const label = option('--label', 'pc');
const port = Number(option('--port', '4177'));
const dataset = option('--dataset', '/pointclouds/lion_takanawa_las/cloud.js');

const SCENARIOS = [
	{ name: 'reference', params: {} },
	{ name: 'edl-on', params: { edl: 1 } },
	{ name: 'attenuated', params: { sizeType: 'attenuated' } },
	{ name: 'adaptive', params: { sizeType: 'adaptive' } },
	{ name: 'big-points', params: { pointSize: 3 } },
	{ name: 'elevation', params: { attribute: 'elevation' } },
	{ name: 'intensity', params: { attribute: 'intensity' } },
	{ name: 'classification', params: { attribute: 'classification' } },
	{ name: 'clip', params: { clip: 1 } },
	{ name: 'background-white', params: { background: 'white' } },
	{ name: 'orthographic', params: { camera: 'orthographic' } },
	{ name: 'high-dpi', params: {}, deviceScaleFactor: 2 },
	{ name: 'zoomed-out', params: { radiusScale: 3 } },
	{ name: 'zoomed-out-big', params: { radiusScale: 3, pointSize: 3 } },
];

/** Half the sum of absolute differences between two normalized histograms. */
function histogramDistance(a, b) {
	if (!a || !b || a.length !== b.length) return 0;
	let total = 0;
	for (let index = 0; index < a.length; index += 1) total += Math.abs(a[index] - b[index]);
	return total / 2;
}

function query(params) {
	const search = new URLSearchParams({ dataset });
	for (const [key, value] of Object.entries(params)) search.set(key, String(value));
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

const colorDistance = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

async function main() {
	const require = createRequire(import.meta.url);
	const viteCli = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
	if (!existsSync(viteCli)) throw new Error('Vite is not installed; run npm ci first.');
	const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

	const outDir = join(here, 'results', `visual-${version}-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
	await mkdir(outDir, { recursive: true });

	const vite = spawn(process.execPath, [viteCli, '--config', 'tests/browser/vite.config.ts', '--port', String(port), '--strictPort'], {
		cwd: root,
		stdio: ['ignore', 'pipe', 'pipe'],
		detached: process.platform !== 'win32',
	});
	let viteLog = '';
	vite.stdout.on('data', (chunk) => (viteLog += chunk));
	vite.stderr.on('data', (chunk) => (viteLog += chunk));

	const browser = await chromium.launch({
		channel: 'chromium',
		args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-vsync'],
	});
	const result = {
		label,
		version,
		startedAt: new Date().toISOString(),
		dataset,
		renderer: null,
		scenarios: [],
		checks: [],
		passed: true,
	};
	try {
		await waitForServer(`http://127.0.0.1:${port}/visual.html`);
		for (const scenario of SCENARIOS) {
			const page = await browser.newPage({
				viewport: { width: 1280, height: 720 },
				deviceScaleFactor: scenario.deviceScaleFactor ?? 1,
			});
			const errors = [];
			page.on('console', (message) => {
				if (message.type() === 'error') errors.push(message.text());
			});
			page.on('pageerror', (error) => errors.push(error.message));
			await page.goto(`http://127.0.0.1:${port}/visual.html?${query(scenario.params)}`);
			await page.waitForFunction(() => window.__visual?.ready === true, null, { timeout: 180_000 });
			const state = await page.evaluate(() => ({
				pixelStats: window.__visual.pixelStats,
				config: window.__visual.config,
				renderer: window.__visual.viewer?.renderer ? {
					width: window.__visual.viewer.renderer.domElement.width,
					height: window.__visual.viewer.renderer.domElement.height,
					pixelRatio: window.devicePixelRatio,
				} : null,
				visibleNodes: window.__visual.pointcloud?.visibleNodes?.length ?? 0,
				edlEnabled: window.__visual.viewer?.useEDL ?? null,
				attribute: window.__visual.pointcloud?.material?.activeAttributeName ?? null,
				sizeType: window.__visual.pointcloud?.material?.pointSizeType ?? null,
			}));
			const shot = join(outDir, `${scenario.name}.png`);
			await page.screenshot({ path: shot });
			if (!result.renderer && state.pixelStats) {
				result.renderer = await page.evaluate(() => {
					const gl = window.__visual.viewer.renderer.domElement.getContext('webgl2');
					const debug = gl.getExtension('WEBGL_debug_renderer_info');
					return {
						renderer: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
						vendor: gl.getParameter(debug.UNMASKED_VENDOR_WEBGL),
						webgl2: true,
						maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
					};
				});
			}
			result.scenarios.push({ name: scenario.name, params: scenario.params, ...state, errors, screenshot: `${scenario.name}.png` });
			await page.close();
			process.stdout.write(`  ${scenario.name}: coverage=${state.pixelStats?.nonBackgroundRatio?.toFixed(3)} colors=${state.pixelStats?.uniqueColors}\n`);
		}

		const byName = Object.fromEntries(result.scenarios.map((scenario) => [scenario.name, scenario]));
		const check = (name, ok, detail) => {
			result.checks.push({ name, ok, detail });
			if (!ok) result.passed = false;
		};
		for (const scenario of result.scenarios) {
			check(`${scenario.name}: no page errors`, scenario.errors.length === 0, scenario.errors.join(' | '));
			check(
				`${scenario.name}: points cover the frame`,
				(scenario.pixelStats?.nonBackgroundRatio ?? 0) > 0.05,
				`nonBackgroundRatio=${scenario.pixelStats?.nonBackgroundRatio}`,
			);
			// Classification is a discrete 20-colour LUT, so it is allowed fewer
			// distinct colours than the continuous gradients.
			const minimumColors = scenario.name === 'classification' ? 20 : 50;
			check(
				`${scenario.name}: colour variety`,
				(scenario.pixelStats?.uniqueColors ?? 0) > minimumColors,
				`uniqueColors=${scenario.pixelStats?.uniqueColors} (>${minimumColors})`,
			);
		}
		const reference = byName.reference.pixelStats;
		check('edl changes the frame', byName['edl-on'].pixelStats.hash !== reference.hash, `hash ${byName['edl-on'].pixelStats.hash} vs ${reference.hash}`);
		check(
			'edl darkens shaded creases (mean luminance drops)',
			byName['edl-on'].pixelStats.meanLuminance < reference.meanLuminance,
			`${byName['edl-on'].pixelStats.meanLuminance.toFixed(2)} < ${reference.meanLuminance.toFixed(2)}`,
		);
		check(
			'attenuated point sizing changes the frame',
			byName.attenuated.pixelStats.hash !== reference.hash,
			`coverage ${byName.attenuated.pixelStats.nonBackgroundRatio.toFixed(3)} vs ${reference.nonBackgroundRatio.toFixed(3)}`,
		);
		check('adaptive point sizing changes the frame', byName.adaptive.pixelStats.hash !== reference.hash, `hash differs`);
		check(
			'big points cover more pixels',
			byName['zoomed-out-big'].pixelStats.nonBackgroundRatio > byName['zoomed-out'].pixelStats.nonBackgroundRatio,
			`${byName['zoomed-out-big'].pixelStats.nonBackgroundRatio.toFixed(3)} > ${byName['zoomed-out'].pixelStats.nonBackgroundRatio.toFixed(3)}`,
		);
		for (const pair of [['elevation', 'intensity'], ['elevation', 'classification'], ['intensity', 'classification'], ['reference', 'elevation'], ['reference', 'classification']]) {
			const a = byName[pair[0]].pixelStats;
			const b = byName[pair[1]].pixelStats;
			const distance = histogramDistance(a.histogram, b.histogram);
			check(
				`${pair[0]} vs ${pair[1]} use different colours`,
				a.hash !== b.hash && distance > 0.05,
				`histogram distance ${distance.toFixed(3)}, avg colour distance ${colorDistance(a.averageColor, b.averageColor).toFixed(1)}`,
			);
		}
		check(
			'clipping removes points',
			byName.clip.pixelStats.nonBackgroundRatio < reference.nonBackgroundRatio,
			`${byName.clip.pixelStats.nonBackgroundRatio.toFixed(3)} < ${reference.nonBackgroundRatio.toFixed(3)}`,
		);
		check(
			'white background changes the clear colour',
			byName['background-white'].pixelStats.background[0] > 200,
			`bg=${byName['background-white'].pixelStats.background}`,
		);
		check(
			'orthographic projection changes the frame',
			byName.orthographic.pixelStats.hash !== reference.hash,
			`coverage ${byName.orthographic.pixelStats.nonBackgroundRatio.toFixed(3)} vs ${reference.nonBackgroundRatio.toFixed(3)}`,
		);
		// Potree 1.x and 2.x render one device pixel per CSS pixel and never call
		// setPixelRatio; the check records the documented behaviour instead of
		// pretending a HiDPI backing store exists.
		check(
			'high-DPI: canvas stays at CSS resolution (documented 1:1 rendering)',
			byName['high-dpi'].renderer?.width === 1280 && byName['high-dpi'].renderer?.height === 720,
			`canvas ${byName['high-dpi'].renderer?.width}x${byName['high-dpi'].renderer?.height}, devicePixelRatio ${byName['high-dpi'].renderer?.pixelRatio}`,
		);
		check('hardware renderer', /nvidia|amd|intel|radeon|geforce/i.test(result.renderer?.renderer ?? ''), result.renderer?.renderer ?? 'unknown');

		const base = join(outDir, 'visual');
		await writeFile(`${base}.json`, JSON.stringify(result, null, 2));
		const rows = result.checks
			.map((entry) => `<tr><td>${entry.ok ? '<span class="ok">PASS</span>' : '<span class="bad">FAIL</span>'}</td><td>${entry.name}</td><td><code>${entry.detail}</code></td></tr>`)
			.join('');
		const shots = result.scenarios
			.map((scenario) => `<figure><img src="${scenario.screenshot}" width="320"><figcaption>${scenario.name}<br><code>${JSON.stringify(scenario.params)}</code></figcaption></figure>`)
			.join('');
		await writeFile(
			`${base}.html`,
			`<!doctype html><meta charset="utf-8"><title>Potree2 visual acceptance — ${label}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:2rem;background:#0f1720;color:#e6edf3}
table{border-collapse:collapse}td,th{border:1px solid #30404d;padding:.3rem .6rem;text-align:left}
.ok{color:#3fb950}.bad{color:#ff7b72}figure{display:inline-block;margin:.5rem}figcaption{color:#9fb0bf;font-size:11px}
code{background:#182530;padding:.05rem .25rem}</style>
<h1>Visual acceptance — ${label}</h1><p>${result.renderer?.renderer ?? ''}</p>
<table><tr><th>Status</th><th>Check</th><th>Evidence</th></tr>${rows}</table>
<h2>Frames</h2>${shots}`,
		);
		console.log(`\nvisual: ${base}.json\nreport: ${base}.html\nshots:  ${outDir}`);
		if (!result.passed) process.exitCode = 1;
	} catch (error) {
		console.error(error);
		console.error(viteLog.split('\n').slice(-20).join('\n'));
		process.exitCode = 1;
	} finally {
		await browser.close().catch(() => {});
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
