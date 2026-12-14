import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const consumerRoot = path.resolve(here, '..');

export function startServer({ root, port, base = '/', resourceBase = '/potree-resources', logFile }) {
	const args = [
		path.join(consumerRoot, 'scripts/server.mjs'),
		'--root', path.join(consumerRoot, root),
		'--port', String(port),
		'--base', base,
		'--resource-base', resourceBase,
		'--log-404', logFile,
	];
	const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
	let output = '';
	child.stderr.on('data', (chunk) => (output += chunk));
	const ready = new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`server timeout: ${output}`)), 10_000);
		child.stdout.on('data', (chunk) => {
			output += chunk;
			if (output.includes('consumer-server')) {
				clearTimeout(timer);
				resolve();
			}
		});
		child.on('exit', (code) => reject(new Error(`server exited ${code}: ${output}`)));
	});
	return {
		baseUrl: `http://127.0.0.1:${port}${base}`,
		ready,
		async close() {
			child.kill('SIGTERM');
			await new Promise((resolve) => child.once('exit', resolve));
		},
	};
}

export function watchPage(page) {
	const consoleErrors = [];
	const pageErrors = [];
	const failedRequests = [];
	const httpErrors = [];
	page.on('console', (msg) => {
		if (msg.type() === 'error') consoleErrors.push(msg.text());
	});
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('requestfailed', (request) => {
		failedRequests.push(`${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`);
	});
	page.on('response', (response) => {
		if (response.status() >= 400) httpErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
	});
	return { consoleErrors, pageErrors, failedRequests, httpErrors };
}
