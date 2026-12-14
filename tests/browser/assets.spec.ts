import { test, expect, type Page } from '@playwright/test';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { createReadStream, statSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const resourcesDir = join(repoRoot, 'resources');

const MIME: Record<string, string> = {
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.json': 'application/json',
};

/** Ephemeral port; Playwright workers run serially but a busy host may own fixed ports. */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createNetServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			probe.close((error) => (error ? reject(error) : resolve(port)));
		});
	});
}

/** CDN-style origin for `runtime.setResourcePath(absolute URL)`. */
function startCdn(): Promise<{ server: Server; url: string }> {
	return new Promise((resolve, reject) => {
		const server = createHttpServer((req, res) => {
			// The CDN base points at `/resources`; serve that mounted prefix.
			const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/resources/, '');
			const file = normalize(join(resourcesDir, rel));
			res.setHeader('Access-Control-Allow-Origin', '*');
			if (!file.startsWith(resourcesDir)) {
				res.statusCode = 403;
				res.end('forbidden');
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
			res.setHeader('Content-Length', String(stat.size));
			createReadStream(file).pipe(res);
		});
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			resolve({ server, url: `http://127.0.0.1:${port}` });
		});
	});
}

async function startVite(base: string): Promise<{ server: ViteDevServer; url: string }> {
	const port = await freePort();
	const server = await createViteServer({
		root: repoRoot,
		base,
		logLevel: 'silent',
		appType: 'mpa',
		server: {
			host: '127.0.0.1',
			port,
			strictPort: true,
			fs: { allow: [repoRoot] },
		},
	});
	await server.listen();
	return { server, url: `http://127.0.0.1:${port}` };
}

const REQUIRED = [
	'images/compas.svg',
	'images/loading.jpg',
	'images/vr_controller_help.jpg',
	'icons/close.svg',
	'icons/eye_2.png',
	'icons/map_icon.png',
	'icons/menu_button.svg',
	'textures/matcap/basic_1.jpg',
	'textures/navigation/B.png',
	'textures/navigation/D.png',
	'textures/navigation/F.png',
	'textures/navigation/L.png',
	'textures/navigation/R.png',
	'textures/navigation/U.png',
	'textures/skybox2/nx.jpg',
	'textures/skybox2/ny.jpg',
	'textures/skybox2/nz.jpg',
	'textures/skybox2/px.jpg',
	'textures/skybox2/py.jpg',
	'textures/skybox2/pz.jpg',
];

interface Probe {
	state: { done: boolean; error: string | null; resourcePath: string | null; reactMounted: boolean };
	urls: string[];
	failures: string[];
}

async function probe(page: Page, url: string): Promise<Probe> {
	const urls: string[] = [];
	const failures: string[] = [];
	page.on('response', (response) => {
		const target = response.url();
		urls.push(target);
		if (response.status() >= 400) failures.push(`${response.status()} ${target}`);
	});
	await page.goto(url);
	await page.waitForFunction(() => window.__assets?.done === true, null, { timeout: 60_000 });
	const state = (await page.evaluate(() => window.__assets))!;
	if (state.error) throw new Error(state.error);
	return { state, urls, failures };
}

function assertRequired(observed: string[], prefix: string) {
	const resources = observed.filter((url) => url.includes('/resources/'));
	for (const asset of REQUIRED) {
		const match = resources.find((url) => new URL(url).pathname === `${prefix}${asset}`);
		expect(match, `${asset} was not requested from ${prefix}`).toBeTruthy();
	}
}

const docMissing = (failures: string[]) =>
	failures.filter((line) => line.includes('/resources/') || line.includes('/assets/'));

test.describe('packaged resource delivery', () => {
	let root: { server: ViteDevServer; url: string };
	let subpath: { server: ViteDevServer; url: string };
	let cdn: { server: Server; url: string };

	test.beforeAll(async () => {
		[root, subpath, cdn] = await Promise.all([startVite('/'), startVite('/app/'), startCdn()]);
	});

	test.afterAll(async () => {
		await root?.server.close();
		await subpath?.server.close();
		await new Promise<void>((resolve) => cdn?.server.close(() => resolve()));
	});

	test('dist layout resolves every required asset for vanilla and React mounts', async ({ page }) => {
		const result = await probe(
			page,
			`${root.url}/tests/browser/assets.html?pkg=/dist/potree.js&react=/dist/react.js`
		);
		expect(result.state.error).toBeNull();
		expect(result.state.reactMounted).toBe(true);
		expect(docMissing(result.failures), result.failures.join('\n')).toEqual([]);
		assertRequired(result.urls, '/resources/');
		expect(
			result.urls.some((url) => new URL(url).pathname.endsWith('/dist/potree.css')),
			'packaged stylesheet was not requested'
		).toBe(true);
		const workerChunks = new Set(
			result.urls
				.map((url) => new URL(url).pathname)
				.filter((path) => /\/assets\/[^/]*Worker[^/]*\.js$/.test(path))
		);
		expect(workerChunks.size, [...workerChunks].join('\n')).toBe(9);
	});

	test('source dev example resolves assets from the repository root', async ({ page }) => {
		const result = await probe(
			page,
			`${root.url}/tests/browser/assets.html?pkg=/src/index.ts`
		);
		expect(result.state.error).toBeNull();
		expect(docMissing(result.failures), result.failures.join('\n')).toEqual([]);
		assertRequired(result.urls, '/resources/');
	});

	test('deployment under a subpath resolves from the mounted package', async ({ page }) => {
		const result = await probe(
			page,
			`${subpath.url}/app/tests/browser/assets.html?pkg=/app/dist/potree.js`
		);
		expect(result.state.resourcePath).toContain('/app/dist/../resources');
		expect(docMissing(result.failures), result.failures.join('\n')).toEqual([]);
		assertRequired(result.urls, '/app/resources/');
	});

	test('relative runtime.setResourcePath resolves against the document base', async ({ page }) => {
		const result = await probe(
			page,
			`${root.url}/tests/browser/assets.html?pkg=/dist/potree.js&resource=${encodeURIComponent('./resources')}&rootBase=1`
		);
		expect(result.state.resourcePath).toBe('./resources');
		expect(docMissing(result.failures), result.failures.join('\n')).toEqual([]);
		assertRequired(result.urls, '/resources/');
	});

	test('runtime.setResourcePath(absolute CDN base) redirects every asset', async ({ page }) => {
		const base = `${cdn.url}/resources`;
		const result = await probe(
			page,
			`${root.url}/tests/browser/assets.html?pkg=/dist/potree.js&resource=${encodeURIComponent(base)}`
		);
		expect(result.state.resourcePath).toBe(base);
		expect(docMissing(result.failures), result.failures.join('\n')).toEqual([]);
		assertRequired(result.urls, '/resources/');
		for (const url of result.urls.filter((value) => value.includes('/resources/'))) {
			expect(url.startsWith(`${base}/`), `${url} ignored the CDN base`).toBe(true);
		}
	});
});
