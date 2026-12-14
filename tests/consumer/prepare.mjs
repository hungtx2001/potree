#!/usr/bin/env node
// Pack the repo into tests/consumer/cache so the consumer apps install the real
// tarball instead of a developer-specific /tmp path or repository sources.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const cacheDir = path.join(here, 'cache');
mkdirSync(cacheDir, { recursive: true });

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npm, ['pack', '--ignore-scripts', '--pack-destination', cacheDir], {
	cwd: repoRoot,
	stdio: 'inherit',
	shell: process.platform === 'win32',
});
console.log(`Packed @hungtx2001/potree into ${cacheDir}`);
