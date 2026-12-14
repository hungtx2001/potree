import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = normalize(join(here, '..', '..'));
const dist = join(repoRoot, 'dist');

const MIME = {
	'.json': 'application/json',
	'.js': 'text/javascript',
	'.laz': 'application/octet-stream',
	'.las': 'application/octet-stream',
	'.bin': 'application/octet-stream',
	'.zst': 'application/octet-stream',
	'.html': 'text/html',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.wasm': 'application/wasm',
	'.txt': 'text/plain',
};

/** Serve repository point cloud fixtures with HTTP Range support (COPC). */
function datasetServer() {
	return {
		name: 'potree-dataset-server',
		configureServer(server) {
			// Public Potree 2.0 dataset (metadata.json format). Proxied so the
			// test exercises the real 2.0 loader without depending on CORS.
			server.middlewares.use('/potree-lion', async (req, res) => {
				try {
					const headers: Record<string, string> = {};
					if (req.headers.range) headers.Range = req.headers.range;
					const upstream = await fetch(`https://potree.org/pointclouds/lion${req.url || '/'}`, { headers });
					const body = Buffer.from(await upstream.arrayBuffer());
					res.statusCode = upstream.status;
					for (const name of ['content-type', 'content-range', 'accept-ranges']) {
						const value = upstream.headers.get(name);
						if (value) res.setHeader(name, value);
					}
					// fetch() transparently decodes content-encoding, so upstream
					// content-length cannot be reused for the buffered body.
					res.setHeader('Content-Length', String(body.length));
					res.end(body);
				} catch (error) {
					res.statusCode = 502;
					res.end(String(error));
				}
			});

			server.middlewares.use('/pointclouds', (req, res, next) => {
				const rel = decodeURIComponent((req.url || '/').split('?')[0]);
				const file = normalize(join(repoRoot, 'pointclouds', rel));
				if (!file.startsWith(join(repoRoot, 'pointclouds'))) {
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
		},
	};
}

export default defineConfig({
	root: here,
	plugins: [react(), datasetServer()],
	resolve: {
		alias: [
			{ find: /^@hungtx2001\/potree\/core$/, replacement: join(dist, 'core.js') },
			{ find: /^@hungtx2001\/potree\/react$/, replacement: join(dist, 'react.js') },
			{ find: /^@hungtx2001\/potree\/cesium$/, replacement: join(dist, 'cesium.js') },
			{ find: /^@hungtx2001\/potree\/css$/, replacement: join(dist, 'potree.css') },
			{ find: /^@hungtx2001\/potree$/, replacement: join(dist, 'potree.js') },
		],
	},
	server: {
		// Bind IPv4 explicitly: Vite's "localhost" default listens on ::1 only on
		// Windows, while Playwright and the benchmark harness poll 127.0.0.1.
		host: '127.0.0.1',
		port: 4173,
		strictPort: true,
		fs: { allow: [repoRoot] },
	},
	build: {
		emptyOutDir: true,
		outDir: join(here, 'dist'),
	},
});
