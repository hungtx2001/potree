#!/usr/bin/env node
// Static server for consumer builds. Mounts the packed package resources and the
// repo pointcloud fixtures; never resolves Potree source paths.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i === -1 ? fallback : process.argv[i + 1];
}

const root = path.resolve(arg('root'));
const port = Number(arg('port', '4173'));
const base = arg('base', '/');
const resourceBase = arg('resource-base', '/potree-resources');
const resourceDir = path.resolve(arg('resource-dir', path.join(repoRoot, 'tests/consumer/node_modules/@hungtx2001/potree/resources')));
const fixtures = path.resolve(arg('fixtures', path.join(repoRoot, 'pointclouds')));
const logFile = arg('log-404', '');
const normalizedBase = base.endsWith('/') ? base : `${base}/`;

const types = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.wasm': 'application/wasm',
	'.bin': 'application/octet-stream',
	'.laz': 'application/octet-stream',
	'.txt': 'text/plain; charset=utf-8',
	'.map': 'application/json',
};

function safeJoin(baseDir, urlPath) {
	const decoded = decodeURIComponent(urlPath.split('?')[0]);
	const rel = decoded.replace(/^\/+/, '');
	const full = path.resolve(baseDir, rel);
	if (!full.startsWith(path.resolve(baseDir))) return null;
	return full;
}

function send(res, status, file, headers = {}) {
	if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
		res.writeHead(404, { 'content-type': 'text/plain' });
		res.end('not found');
		return;
	}
	res.writeHead(status, {
		'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
		'cache-control': 'no-store',
		...headers,
	});
	fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
	const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
	let pathname = url.pathname;

	if (pathname === '/favicon.ico') {
		res.writeHead(204);
		return res.end();
	}

	if (pathname === resourceBase || pathname.startsWith(`${resourceBase}/`)) {
		const rel = pathname.slice(resourceBase.length);
		return send(res, 200, safeJoin(resourceDir, rel));
	}

	if (pathname === '/pointclouds' || pathname.startsWith('/pointclouds/')) {
		return send(res, 200, safeJoin(fixtures, pathname.slice('/pointclouds'.length)));
	}

	if (pathname === normalizedBase.slice(0, -1)) {
		res.writeHead(302, { location: normalizedBase });
		return res.end();
	}

	if (!pathname.startsWith(normalizedBase)) {
		if (logFile) fs.appendFileSync(logFile, `${JSON.stringify({ status: 404, path: pathname })}\n`);
		res.writeHead(404, { 'content-type': 'text/plain' });
		return res.end('not found');
	}

	const rel = pathname.slice(normalizedBase.length);
	const candidate = safeJoin(root, rel || 'index.html');
	if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
		return send(res, 200, candidate);
	}
	// SPA fallback: Next export and the sample apps use one HTML entry.
	const index = safeJoin(root, 'index.html');
	if (index && fs.existsSync(index)) return send(res, 200, index);

	if (logFile) fs.appendFileSync(logFile, `${JSON.stringify({ status: 404, path: pathname })}\n`);
	res.writeHead(404, { 'content-type': 'text/plain' });
	res.end('not found');
});

server.listen(port, '127.0.0.1', () => {
	process.stdout.write(`consumer-server http://127.0.0.1:${port}${normalizedBase} root=${root}\n`);
});
