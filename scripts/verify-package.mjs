#!/usr/bin/env node
/**
 * External consumer verification for the packed npm tarball.
 *
 * Every scenario installs the real `*.tgz` (never npm link/workspace) into a
 * fresh project outside the repository. Browser checks use Playwright and a
 * fixture server that supports CORS + HTTP Range (COPC).
 */
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
const SKIP_BROWSER = process.argv.includes('--no-browser');

const results = [];
let failures = 0;

function run(cmd, args, cwd, { capture = true, env = {} } = {}) {
	const started = Date.now();
	const output = execFileSync(cmd, args, {
		cwd,
		encoding: 'utf8',
		stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
		env: { ...process.env, ...env },
		timeout: 300_000,
	});
	return { output, ms: Date.now() - started };
}

function npm(args, cwd) {
	return run('npm', args, cwd);
}

function record(name, ok, detail, ms) {
	results.push({ name, ok, detail, ms });
	if (!ok) failures++;
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ms ? ` (${ms}ms)` : ''}${ok ? '' : `\n  ${detail}`}`);
}

function project(name, files) {
	const dir = join(work, name);
	mkdirSync(dir, { recursive: true });
	for (const [file, content] of Object.entries(files)) {
		const target = join(dir, file);
		mkdirSync(resolve(target, '..'), { recursive: true });
		writeFileSync(target, content);
	}
	return dir;
}

const work = mkdtempSync(join(tmpdir(), 'potree2-consumers-'));
console.log(`workdir: ${work}`);

// ---------------------------------------------------------------------------
// Pack
// ---------------------------------------------------------------------------
const packDir = join(work, '_pack');
mkdirSync(packDir, { recursive: true });
run('npm', ['run', 'build'], ROOT, { capture: false });
const packOutput = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', packDir], ROOT).output);
const tgz = join(packDir, packOutput[0].filename);
console.log(`tarball: ${tgz} (${packOutput[0].size} bytes packed, ${packOutput[0].unpackedSize} unpacked)`);

// Tarball contents.
// Windows bsdtar ends lines with CRLF; a stray \r makes every entry compare unequal.
const tarList = run('tar', ['-tzf', tgz], ROOT).output.split(/\r?\n/).filter(Boolean);
const mustInclude = [
	'package/dist/potree.js',
	'package/dist/potree.cjs',
	'package/dist/potree.d.ts',
	'package/dist/potree.d.cts',
	'package/dist/core.js',
	'package/dist/core.cjs',
	'package/dist/core.d.ts',
	'package/dist/react.js',
	'package/dist/cesium.js',
	'package/dist/potree.css',
	'package/resources/icons/close.svg',
	'package/package.json',
];
for (const required of mustInclude) {
	record(`tarball includes ${required}`, tarList.includes(required), tarList.filter((f) => f.includes('potree')).slice(0, 20).join('\n'), 0);
}
const forbidden = tarList.filter((f) =>
	f.startsWith('package/src/') ||
	f.startsWith('package/tests/') ||
	f.startsWith('package/examples/') ||
	f.startsWith('package/pointclouds/') ||
	f.includes('node_modules/') ||
	f.startsWith('package/.orchestration')
);
record('tarball excludes source/tests/examples/fixtures', forbidden.length === 0, forbidden.slice(0, 20).join('\n'), 0);

// ---------------------------------------------------------------------------
// Shared fixture server (CORS + Range) used by browser scenarios
// ---------------------------------------------------------------------------
const MIME = {
	'.json': 'application/json',
	'.laz': 'application/octet-stream',
	'.las': 'application/octet-stream',
	'.bin': 'application/octet-stream',
	'.zst': 'application/octet-stream',
	'.js': 'text/javascript',
	'.html': 'text/html',
};
let fixturePort = 0;
const fixtureServer = createServer(async (req, res) => {
	res.setHeader('Access-Control-Allow-Origin', '*');
	res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
	res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
	res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
	if (req.method === 'OPTIONS') {
		res.statusCode = 204;
		res.end();
		return;
	}
	const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
	if (urlPath.startsWith('/remote-potree/')) {
		try {
			const headers = {};
			if (req.headers.range) headers.Range = req.headers.range;
			const upstream = await fetch(`https://potree.org/pointclouds/lion${urlPath.slice('/remote-potree'.length)}`, { headers });
			const body = Buffer.from(await upstream.arrayBuffer());
			res.statusCode = upstream.status;
			for (const name of ['content-type', 'content-range', 'accept-ranges']) {
				const value = upstream.headers.get(name);
				if (value) res.setHeader(name, value);
			}
			res.setHeader('Content-Length', String(body.length));
			res.end(body);
		} catch (error) {
			res.statusCode = 502;
			res.end(String(error));
		}
		return;
	}
	const file = normalize(join(ROOT, urlPath));
	if (!file.startsWith(join(ROOT, 'pointclouds'))) {
		res.statusCode = 404;
		res.end('not found');
		return;
	}
	let stat;
	try {
		stat = statSync(file);
	} catch {
		res.statusCode = 404;
		res.end('not found');
		return;
	}
	res.setHeader('Content-Type', MIME[extname(file)] || 'application/octet-stream');
	res.setHeader('Accept-Ranges', 'bytes');
	const range = req.headers.range;
	if (range) {
		const match = /^bytes=(\d*)-(\d*)$/.exec(range);
		if (match) {
			const start = match[1] ? Number(match[1]) : 0;
			const end = match[2] ? Number(match[2]) : stat.size - 1;
			res.statusCode = 206;
			res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
			res.setHeader('Content-Length', String(end - start + 1));
			createReadStream(file, { start, end }).pipe(res);
			return;
		}
	}
	res.setHeader('Content-Length', String(stat.size));
	createReadStream(file).pipe(res);
});
await new Promise((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
fixturePort = fixtureServer.address().port;

function install(dir, deps = []) {
	const t0 = Date.now();
	npm(['install', '--no-audit', '--no-fund', tgz, ...deps], dir);
	return Date.now() - t0;
}

function writePackage(dir, pkg) {
	writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
}

function selected(name) {
	return !ONLY || ONLY.split(',').includes(name);
}

// ---------------------------------------------------------------------------
// 1. Node ESM + CJS + DOM-free core import
// ---------------------------------------------------------------------------
if (selected('node')) {
	const dir = project('node', {
		'package.json': JSON.stringify({ name: 'consumer-node', private: true, version: '1.0.0' }, null, 2),
	});
	const ms = install(dir, ['three@0.186.0']);
	try {
		const esm = run('node', ['--input-type=module', '-e', `
			import * as core from 'potree2/core';
			import * as root from 'potree2';
			if (typeof core.loadPointCloud !== 'function') throw new Error('loadPointCloud missing');
			if (typeof core.updatePointClouds !== 'function') throw new Error('updatePointClouds missing');
			if (typeof root.Viewer !== 'function') throw new Error('Viewer missing');
			if (typeof document !== 'undefined') throw new Error('DOM unexpectedly present');
			console.log('esm-ok', Object.keys(core).length, Object.keys(root).length);
		`], dir);
		const cjs = run('node', ['-e', `
			const core = require('potree2/core');
			const root = require('potree2');
			if (typeof core.loadPointCloud !== 'function') throw new Error('loadPointCloud missing');
			if (typeof root.Viewer !== 'function') throw new Error('Viewer missing');
			console.log('cjs-ok', Object.keys(core).length, Object.keys(root).length);
		`], dir);
		record('node: ESM + CJS + headless import', esm.output.includes('esm-ok') && cjs.output.includes('cjs-ok'), esm.output + cjs.output, ms);
	} catch (error) {
		record('node: ESM + CJS + headless import', false, String(error.stdout || error.message), ms);
	}
}

// ---------------------------------------------------------------------------
// 2. TypeScript resolution (node16 + bundler)
// ---------------------------------------------------------------------------
if (selected('typescript')) {
	const dir = project('typescript', {
		'package.json': JSON.stringify({ name: 'consumer-ts', private: true, version: '1.0.0', type: 'module' }, null, 2),
		'tsconfig.json': JSON.stringify({
			compilerOptions: {
				target: 'ES2022',
				module: 'NodeNext',
				moduleResolution: 'NodeNext',
				strict: true,
				noEmit: true,
				skipLibCheck: false,
				lib: ['ES2022', 'DOM'],
			},
			include: ['src'],
		}, null, 2),
		'src/main.ts': `
			import { Viewer, loadPointCloud, type LoadPointCloudResult } from 'potree2';
			import { PointCloudOctree, updatePointClouds, type PointCloudMaterial } from 'potree2/core';
			import { PotreeViewer, usePotree } from 'potree2/react';
			import type { CesiumControls } from 'potree2/cesium';
			const viewer: Viewer = new Viewer(document.createElement('div'));
			const promise: Promise<LoadPointCloudResult> = loadPointCloud('x');
			const material: PointCloudMaterial | undefined = (undefined as PointCloudOctree | undefined)?.material;
			void viewer; void promise; void material; void updatePointClouds;
			void PotreeViewer; void usePotree;
			const controls: CesiumControls = null as unknown as CesiumControls;
			void controls;
		`,
	});
	const ms = install(dir, ['three@0.186.0', 'react@19', 'react-dom@19', '@types/react@19', '@types/react-dom@19', '@types/three@0.186', 'typescript@5.9']);
	try {
		const tsc = run('npx', ['tsc', '-p', '.'], dir);
		record('typescript: NodeNext resolution + declarations', !tsc.output.includes('error TS'), tsc.output, ms);
	} catch (error) {
		record('typescript: NodeNext resolution + declarations', false, String(error.stdout || error.message), ms);
	}
}

// ---------------------------------------------------------------------------
// 3. Vite vanilla + browser runtime with all formats
// ---------------------------------------------------------------------------
if (selected('vite')) {
	const dir = project('vite-vanilla', {
		'package.json': JSON.stringify({
			name: 'consumer-vite', private: true, version: '1.0.0', type: 'module',
			scripts: { build: 'vite build', preview: 'vite preview --port 5199 --strictPort' },
		}, null, 2),
		'index.html': `<!doctype html><html><body style="margin:0;background:#111"><div id="app" style="width:1280px;height:800px"></div><script type="module" src="/main.js"></script></body></html>`,
		'main.js': `
			import { Viewer, loadPointCloud } from 'potree2';
			import 'potree2/css';
			window.__result = { done: false, datasets: [], errors: [] };
			const base = 'http://127.0.0.1:${fixturePort}';
			const datasets = [
				['potree2', '/remote-potree/metadata.json'],
				['potree1', '/pointclouds/lion_takanawa/cloud.js'],
				['potree1-laz', '/pointclouds/lion_takanawa_laz/cloud.js'],
				['copc', '/pointclouds/lion_takanawa.copc.laz'],
				['ept-bin', '/pointclouds/lion_takanawa_ept_bin/ept.json'],
				['ept-laz', '/pointclouds/lion_takanawa_ept_laz/ept.json'],
				['ept-zst', '/pointclouds/lion_takanawa_ept_zst/ept.json'],
			];
			const viewer = new Viewer(document.getElementById('app'));
			viewer.setPointBudget(500000);
			const wait = (ms) => new Promise(r => setTimeout(r, ms));
			function capture() {
				try {
					const src = viewer.renderer?.domElement;
					if (!src || !src.width) return null;
					const w = 320, h = Math.max(1, Math.round(src.height / src.width * w));
					const c = document.createElement('canvas'); c.width = w; c.height = h;
					const ctx = c.getContext('2d'); ctx.drawImage(src, 0, 0, w, h);
					return ctx.getImageData(0, 0, w, h).data;
				} catch { return null; }
			}
			function changed(baseline) {
				const frame = capture();
				if (!frame || !baseline || frame.length !== baseline.length) return 0;
				let n = 0;
				for (let i = 0; i < frame.length; i += 4) {
					if (Math.abs(frame[i] - baseline[i]) > 12 || Math.abs(frame[i + 1] - baseline[i + 1]) > 12 || Math.abs(frame[i + 2] - baseline[i + 2]) > 12) n++;
				}
				return n;
			}
			(async () => {
				await wait(400);
				const baseline = capture();
				for (const [name, path] of datasets) {
					const entry = { name, ok: false };
					try {
						viewer.scene.removeAllPointClouds();
						const started = performance.now();
						const { pointcloud } = await loadPointCloud(base + path, name);
						viewer.scene.addPointCloud(pointcloud);
						viewer.fitToScreen();
						let loaded = 0, pixels = 0, nonRoot = false;
						const t0 = performance.now();
						while (performance.now() - t0 < 25000) {
							loaded = (pointcloud.visibleNodes || []).reduce((sum, n) => {
								const g = n.geometryNode || n;
								if (g.loaded && g.level > 0) nonRoot = true;
								return sum + (g.loaded ? g.numPoints || 0 : 0);
							}, 0);
							pixels = changed(baseline);
							if (loaded > 0 && pixels > 200 && (name !== 'potree2' || nonRoot)) break;
							await wait(200);
						}
						entry.points = loaded;
						entry.changedPixels = pixels;
						entry.nonRootLoaded = nonRoot;
						entry.ms = Math.round(performance.now() - started);
						entry.ok = loaded > 0 && pixels > 200 && (name !== 'potree2' || nonRoot);
						entry.canvas = !!viewer.renderer?.domElement;
						entry.containerClass = document.getElementById('app').className;
					} catch (error) {
						entry.error = String(error?.stack || error?.message || error);
					}
					window.__result.datasets.push(entry);
				}
				viewer.destroy();
				window.__result.afterDestroyCanvases = document.querySelectorAll('canvas').length;
				window.__result.done = true;
			})().catch((error) => { window.__result.fatal = String(error); window.__result.done = true; });
		`,
	});
	const ms = install(dir, ['three@0.186.0', 'vite@5']);
	try {
		const build = run('npx', ['vite', 'build'], dir);
		record('vite: production build', existsSync(join(dir, 'dist/index.html')), build.output, ms);
		const css = readFileSync(join(dir, 'dist', 'assets', readdirSync(join(dir, 'dist/assets')).find((f) => f.endsWith('.css'))), 'utf8');
		record('vite: CSS scoped to .potree_container', css.includes('.potree_container') && !/(^|})\s*:root\s*{/.test(css), css.slice(0, 300), 0);
	} catch (error) {
		record('vite: production build', false, String(error.stdout || error.message), ms);
	}
}

// ---------------------------------------------------------------------------
// 4. React 19 StrictMode + Vite
// ---------------------------------------------------------------------------
if (selected('react')) {
	const dir = project('vite-react', {
		'package.json': JSON.stringify({
			name: 'consumer-react', private: true, version: '1.0.0', type: 'module',
			scripts: { build: 'vite build' },
		}, null, 2),
		'index.html': `<!doctype html><html><body style="margin:0"><div id="root" style="width:100vw;height:100vh"></div><script type="module" src="/main.jsx"></script></body></html>`,
		'main.jsx': `
			import React, { StrictMode } from 'react';
			import { createRoot } from 'react-dom/client';
			import { PotreeViewer } from 'potree2/react';
			import 'potree2/css';
			function App() {
				return <PotreeViewer />;
			}
			const root = createRoot(document.getElementById('root'));
			root.render(<StrictMode><App /></StrictMode>);
			window.__count = () => document.querySelectorAll('canvas').length;
		`,
	});
	const ms = install(dir, ['three@0.186.0', 'react@19', 'react-dom@19', 'vite@5', '@vitejs/plugin-react@4']);
	try {
		const build = run('npx', ['vite', 'build'], dir);
		record('react 19: production build (StrictMode)', existsSync(join(dir, 'dist/index.html')), build.output, ms);
	} catch (error) {
		record('react 19: production build (StrictMode)', false, String(error.stdout || error.message), ms);
	}
}

// ---------------------------------------------------------------------------
// 5. Webpack 5 ESM + CJS
// ---------------------------------------------------------------------------
if (selected('webpack')) {
	const dir = project('webpack', {
		'package.json': JSON.stringify({ name: 'consumer-webpack', private: true, version: '1.0.0' }, null, 2),
		'webpack.config.cjs': `
			const path = require('path');
			module.exports = {
				mode: 'production',
				module: { rules: [{ test: /\.css$/i, use: ['style-loader', 'css-loader'] }] },
				target: 'web',
				entry: { esm: './src/esm.js', cjs: './src/cjs.cjs' },
				output: { path: path.resolve(__dirname, 'dist'), filename: '[name].js' },
				resolve: { extensions: ['.js', '.cjs'] },
			};
		`,
		'src/esm.js': `import { Viewer, loadPointCloud } from 'potree2'; import 'potree2/css'; console.log(Viewer, loadPointCloud);`,
		'src/cjs.cjs': `const { loadPointCloud } = require('potree2/core'); console.log(loadPointCloud);`,
	});
	const ms = install(dir, ['three@0.186.0', 'webpack@5', 'webpack-cli@6', 'css-loader@7', 'style-loader@4']);
	try {
		const build = run('npx', ['webpack', '--config', 'webpack.config.cjs'], dir);
		record('webpack 5: ESM + CJS consumer bundle', existsSync(join(dir, 'dist/esm.js')) && existsSync(join(dir, 'dist/cjs.js')), build.output.slice(-1200), ms);
	} catch (error) {
		record('webpack 5: ESM + CJS consumer bundle', false, String(error.stdout || error.message).slice(-2000), ms);
	}
}

// ---------------------------------------------------------------------------
// 6. Next.js client-only usage
// ---------------------------------------------------------------------------
if (selected('next')) {
	const dir = project('next', {
		'package.json': JSON.stringify({
			name: 'consumer-next', private: true, version: '1.0.0',
			scripts: { build: 'next build' },
		}, null, 2),
		'next.config.mjs': `export default { reactStrictMode: true };`,
		'app/layout.tsx': `import 'potree2/css';
			export default function Layout({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }`,
		'app/page.tsx': `'use client';
			import dynamic from 'next/dynamic';
			const Viewer = dynamic(() => import('./viewer'), { ssr: false });
			export default function Page() { return <Viewer />; }`,
		'app/viewer.tsx': `'use client';
			import { PotreeViewer } from 'potree2/react';
			export default function Viewer() { return <PotreeViewer />; }`,
		'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', lib: ['DOM', 'ES2022'], jsx: 'preserve', module: 'esnext', moduleResolution: 'bundler', strict: true, noEmit: true, esModuleInterop: true, skipLibCheck: true, plugins: [{ name: 'next' }] }, include: ['**/*.ts', '**/*.tsx'] }, null, 2),
	});
	const ms = install(dir, ['three@0.186.0', 'next@15', 'react@19', 'react-dom@19', 'typescript@5.9', '@types/react@19', '@types/node@22']);
	try {
		const build = run('npx', ['next', 'build'], dir, { env: { NEXT_TELEMETRY_DISABLED: '1' } });
		record('next.js: client-only build (SSR safe)', existsSync(join(dir, '.next')), build.output.slice(-1500), ms);
	} catch (error) {
		record('next.js: client-only build (SSR safe)', false, String(error.stdout || error.message).slice(-2500), ms);
	}
}

// ---------------------------------------------------------------------------
// 7. Cesium integration
// ---------------------------------------------------------------------------
if (selected('cesium')) {
	const dir = project('cesium', {
		'package.json': JSON.stringify({ name: 'consumer-cesium', private: true, version: '1.0.0', type: 'module', scripts: { build: 'vite build' } }, null, 2),
		'index.html': `<!doctype html><html><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>`,
		'main.js': `
			import { CesiumControls, CesiumPotreeOverlay } from 'potree2/cesium';
			import { Viewer } from 'potree2';
			console.log(CesiumControls, CesiumPotreeOverlay, Viewer);
		`,
	});
	const ms = install(dir, ['three@0.186.0', 'cesium@1.135', 'react@19', 'react-dom@19', 'vite@5']);
	try {
		const build = run('npx', ['vite', 'build'], dir);
		record('cesium: integration entry builds with cesium peer', existsSync(join(dir, 'dist/index.html')), build.output.slice(-1200), ms);
	} catch (error) {
		record('cesium: integration entry builds with cesium peer', false, String(error.stdout || error.message).slice(-2000), ms);
	}
}

// ---------------------------------------------------------------------------
// 8. Subpath deployment
// ---------------------------------------------------------------------------
if (selected('subpath')) {
	const dir = project('subpath', {
		'package.json': JSON.stringify({ name: 'consumer-subpath', private: true, version: '1.0.0', type: 'module', scripts: { build: 'vite build' } }, null, 2),
		'vite.config.js': `import { defineConfig } from 'vite'; export default defineConfig({ base: '/apps/potree/' });`,
		'index.html': `<!doctype html><html><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>`,
		'main.js': `import { loadPointCloud } from 'potree2/core'; import 'potree2/css'; console.log(loadPointCloud);`,
	});
	const ms = install(dir, ['three@0.186.0', 'vite@5']);
	try {
		const build = run('npx', ['vite', 'build'], dir);
		const html = readFileSync(join(dir, 'dist/index.html'), 'utf8');
		record('subpath: base-prefixed production build', html.includes('/apps/potree/assets/'), build.output.slice(-800), ms);
	} catch (error) {
		record('subpath: base-prefixed production build', false, String(error.stdout || error.message).slice(-1500), ms);
	}
}

// ---------------------------------------------------------------------------
// Browser runner for packed Vite consumer
// ---------------------------------------------------------------------------
async function runBrowserScenario() {
	if (SKIP_BROWSER || !selected('vite') || !results.some((r) => r.name === 'vite: production build' && r.ok)) return;
	const dir = join(work, 'vite-vanilla');
	const { chromium } = await import('playwright');
	// A stale preview server would make this scenario silently test an old build.
	try {
		const stale = await fetch('http://127.0.0.1:5199/');
		if (stale.ok) throw new Error('port 5199 is already in use; stop the previous preview server');
	} catch (error) {
		if (error instanceof Error && error.message.includes('already in use')) throw error;
	}
	// Vite's `localhost` binds ::1 only on Windows; the runner polls 127.0.0.1.
	const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '5199', '--strictPort'], {
		cwd: dir,
		stdio: 'ignore',
		detached: true,
	});
	const started = Date.now();
	let browser;
	try {
		for (;;) {
			try {
				const response = await fetch('http://127.0.0.1:5199/');
				if (response.ok) break;
			} catch {}
			if (Date.now() - started > 30_000) throw new Error('preview server did not start');
			await new Promise((r) => setTimeout(r, 250));
		}
		// POTREE_BROWSER_GPU=1 runs the packed-consumer browser check on the
		// physical GPU (hardware acceptance); the default stays portable.
		browser = await chromium.launch({
			headless: true,
			channel: 'chromium',
			args: process.env.POTREE_BROWSER_GPU === '1'
				? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization']
				: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
		});
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const failed = [];
		page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
		page.on('pageerror', (e) => failed.push(`pageerror ${e.message}`));
		await page.goto('http://127.0.0.1:5199/');
		await page.waitForFunction(() => window.__result?.done === true, null, { timeout: 180_000 });
		const result = await page.evaluate(() => window.__result);
		const bad = result.datasets.filter((d) => !d.ok);
		record(
			'vite browser: packed consumers load Potree2/1/LAZ/COPC/EPT-bin/laz/zst',
			!result.fatal && bad.length === 0 && failed.length === 0,
			JSON.stringify({ fatal: result.fatal, bad, failed, result: result.datasets }, null, 2),
			Date.now() - started
		);
		await page.screenshot({ path: join(work, 'packed-consumer.png') });
	} catch (error) {
		record('vite browser: packed consumers load Potree2/1/LAZ/COPC/EPT-bin/laz/zst', false, String(error.stack || error), Date.now() - started);
	} finally {
		await browser?.close();
		try {
			process.kill(-server.pid, 'SIGTERM');
		} catch {
			server.kill('SIGTERM');
		}
	}
}
await runBrowserScenario();

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
fixtureServer.close();
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed. workdir=${work}`);
if (failures > 0) {
	console.error(`FAIL: ${failures} check(s) failed.`);
	process.exitCode = 1;
} else if (!process.argv.includes('--keep')) {
	// Windows keeps handles on the temp tree for a moment after the child
	// processes exit; a failed cleanup must not turn 23/23 into a failure.
	try {
		rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	} catch (error) {
		console.warn(`could not remove ${work}: ${error.code || error.message}`);
	}
}
