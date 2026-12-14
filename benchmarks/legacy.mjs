#!/usr/bin/env node
/**
 * Hardware benchmark for the legacy `feature/webodm-sync` (Potree 1.8.0) build.
 *
 * The VPS run could only use SwiftShader and never produced a like-for-like
 * GPU comparison. This runner serves a legacy worktree from disk, drives the
 * same page with hardware Chromium and writes an artifact in the same shape as
 * `benchmarks/run.mjs`, so the two JSON files can be compared directly.
 *
 *   git worktree add ../potree-legacy --detach origin/feature/webodm-sync
 *   cp docs/acceptance/legacy-harness/legacy-benchmark.html ../potree-legacy/examples/
 *   (cd ../potree-legacy && npm ci)              # postinstall runs `gulp build pack`
 *   node benchmarks/legacy.mjs --label rtx2060 --cycles 3
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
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
const port = Number(option('--port', '8098'));
const cycles = Math.max(1, Number(option('--cycles', '3')));
const legacyRoot = resolve(option('--legacy-root', join(root, '..', 'potree-legacy')));
const dataset = option('--dataset', '../pointclouds/lion_takanawa/cloud.js');
const comparePath = option('--compare', null);

const MIME = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.bin': 'application/octet-stream',
	'.las': 'application/octet-stream',
	'.laz': 'application/octet-stream',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.svg': 'image/svg+xml',
	'.wasm': 'application/wasm',
};

function serve(directory) {
	const base = normalize(directory);
	return createServer((request, response) => {
		const relativePath = decodeURIComponent((request.url || '/').split('?')[0]);
		const file = normalize(join(base, relativePath));
		if (!file.startsWith(base)) {
			response.statusCode = 403;
			response.end('forbidden');
			return;
		}
		let stat;
		try {
			stat = statSync(file);
		} catch {
			response.statusCode = 404;
			response.end('not found');
			return;
		}
		if (stat.isDirectory()) {
			response.statusCode = 404;
			response.end('directory');
			return;
		}
		response.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream');
		response.setHeader('Accept-Ranges', 'bytes');
		const range = request.headers.range;
		if (range) {
			const match = /^bytes=(\d*)-(\d*)$/.exec(range);
			if (match) {
				const start = match[1] ? Number(match[1]) : 0;
				const end = match[2] ? Number(match[2]) : stat.size - 1;
				response.statusCode = 206;
				response.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
				response.setHeader('Content-Length', String(end - start + 1));
				createReadStream(file, { start, end }).pipe(response);
				return;
			}
		}
		response.setHeader('Content-Length', String(stat.size));
		createReadStream(file).pipe(response);
	});
}

async function main() {
	if (!existsSync(join(legacyRoot, 'build', 'potree', 'potree.js'))) {
		console.error(`Legacy build missing at ${join(legacyRoot, 'build', 'potree', 'potree.js')}`);
		console.error('Run `npm ci` inside the legacy worktree (its postinstall runs the gulp build).');
		process.exitCode = 1;
		return;
	}
	const outDir = join(here, 'results');
	await mkdir(outDir, { recursive: true });
	const server = serve(legacyRoot);
	await new Promise((resolveListen) => server.listen(port, '127.0.0.1', resolveListen));

	let browser;
	try {
		browser = await chromium.launch({
			channel: 'chromium',
			args: [
				'--enable-precise-memory-info',
				'--ignore-gpu-blocklist',
				'--enable-gpu-rasterization',
				'--disable-frame-rate-limit',
				'--disable-gpu-vsync',
				'--js-flags=--expose-gc',
			],
		});
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const consoleErrors = [];
		page.on('console', (message) => {
			if (message.type() === 'error' && !/favicon/i.test(message.text())) consoleErrors.push(message.text());
		});
		page.on('pageerror', (error) => consoleErrors.push(error.message));
		await page.goto(`http://127.0.0.1:${port}/examples/legacy-benchmark.html?cycles=${cycles}&dataset=${encodeURIComponent(dataset)}`);
		await page.waitForFunction(() => window.__benchmark?.done === true, null, { timeout: 900_000 });
		const state = await page.evaluate(() => window.__benchmark);
		const renderer = await page.evaluate(() => {
			const canvas = document.querySelector('#potree_render_area canvas') || document.querySelector('canvas');
			if (!canvas) return null;
			const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
			if (!gl) return null;
			const debug = gl.getExtension('WEBGL_debug_renderer_info');
			return {
				webgl2: Boolean(canvas.getContext('webgl2')),
				vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null,
				renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
			};
		});
		const result = {
			label,
			version: '1.8.0',
			dataset: state.dataset,
			startedAt: new Date().toISOString(),
			passed: (state.errors?.length ?? 0) === 0 && consoleErrors.length === 0,
			errors: [...(state.errors ?? []), ...consoleErrors],
			metrics: state.metrics,
			environment: {
				platform: process.platform,
				arch: process.arch,
				node: process.version,
				browserVersion: browser.version(),
				legacyRoot,
				renderer,
				hardwareAccelerated: renderer ? !/swiftshader|software|llvmpipe/i.test(`${renderer.renderer}`) : null,
			},
		};
		if (comparePath) {
			const previous = JSON.parse(await readFile(resolve(comparePath), 'utf8'));
			result.comparison = ['avgFps', 'loadMs', 'firstVisibleMs'].map((key) => {
				const current = key === 'avgFps' ? result.metrics.frames?.avgFps : result.metrics[key];
				const prior = key === 'avgFps' ? previous.metrics?.frames?.avgFps : previous.metrics?.[key];
				return { key, current, previous: prior, delta: typeof current === 'number' && typeof prior === 'number' ? current - prior : null };
			});
		}
		const stamp = new Date().toISOString().replace(/[:.]/g, '-');
		const base = join(outDir, `${result.version}-legacy-${label}-${stamp}`);
		await writeFile(`${base}.json`, JSON.stringify(result, null, 2));
		await page.screenshot({ path: `${base}.png` }).catch(() => {});
		console.log(JSON.stringify({ json: `${base}.json`, png: `${base}.png`, passed: result.passed, errors: result.errors, environment: result.environment, metrics: result.metrics }, null, 2));
		if (!result.passed) process.exitCode = 1;
		if (!result.environment.hardwareAccelerated) {
			console.error('FAIL: legacy run did not use the physical GPU.');
			process.exitCode = 2;
		}
	} catch (error) {
		console.error(error);
		process.exitCode = 1;
	} finally {
		await browser?.close().catch(() => {});
		server.close();
	}
}

await main();
process.exit(process.exitCode ?? 0);
