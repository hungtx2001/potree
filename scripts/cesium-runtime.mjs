#!/usr/bin/env node
/**
 * Reproducible Cesium runtime provisioning for the N09 browser test.
 *
 * Cesium is an optional peer, so it is not installed into the repo's
 * node_modules. `npm run cesium:prepare` installs the pinned runtime into a
 * private cache directory (default `.cache/cesium`) using npm's own platform
 * independent extraction — no /tmp path, no shell `tar`, and no manual files.
 *
 * Environment overrides:
 *   POTREE_CESIUM_VERSION  runtime version (default 1.127.0)
 *   POTREE_CESIUM_CACHE    cache root (default <repo>/.cache/cesium)
 *
 * Print the resolved Build/Cesium directory when the runtime is present.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CESIUM_VERSION = process.env.POTREE_CESIUM_VERSION || '1.127.0';
export const CESIUM_CACHE = resolve(
	process.env.POTREE_CESIUM_CACHE || join(dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'cesium')
);

/** Directory containing Cesium.js and the runtime Assets/Workers/Widgets. */
export function cesiumRoot(version = CESIUM_VERSION, cache = CESIUM_CACHE) {
	return join(cache, `cesium-${version}`, 'node_modules', 'cesium', 'Build', 'Cesium');
}

/** Absolute path to the runtime entry script. */
export function cesiumEntry(version = CESIUM_VERSION, cache = CESIUM_CACHE) {
	return join(cesiumRoot(version, cache), 'Cesium.js');
}

function npmInstall(prefix, version) {
	const args = [
		'install',
		`cesium@${version}`,
		'--ignore-scripts',
		'--no-save',
		'--no-audit',
		'--no-fund',
		'--prefix',
		prefix,
	];
	// `npm run cesium:prepare` exposes npm-cli.js; running it through the Node
	// binary keeps Windows paths with spaces intact and avoids cmd.exe quoting.
	const npmCli = process.env.npm_execpath;
	const useCli = Boolean(npmCli && /\.(c?js|mjs)$/.test(npmCli));
	const command = useCli ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm';
	const result = spawnSync(command, useCli ? [npmCli, ...args] : args, {
		stdio: 'inherit',
		shell: !useCli && process.platform === 'win32',
	});
	if (result.error) throw result.error;
	if (result.status !== 0) {
		throw new Error(`npm install cesium@${version} failed with exit code ${result.status}`);
	}
}

/**
 * Ensure the pinned Cesium runtime exists; install it atomically when missing.
 * Safe for concurrent runs: installs into a private temp directory and renames
 * the finished tree into place.
 */
export function ensureCesium({ version = CESIUM_VERSION, cache = CESIUM_CACHE, log = console.log } = {}) {
	const entry = cesiumEntry(version, cache);
	if (existsSync(entry)) return cesiumRoot(version, cache);

	const target = join(cache, `cesium-${version}`);
	const temp = `${target}.tmp-${process.pid}-${Date.now()}`;
	mkdirSync(dirname(target), { recursive: true });
	rmSync(temp, { recursive: true, force: true });
	mkdirSync(temp, { recursive: true });
	log(`[cesium] installing ${version} into ${target}`);
	try {
		npmInstall(temp, version);
		if (!existsSync(join(temp, 'node_modules', 'cesium', 'Build', 'Cesium', 'Cesium.js'))) {
			throw new Error('npm install completed but node_modules/cesium/Build/Cesium/Cesium.js is missing');
		}
		try {
			renameSync(temp, target);
		} catch (error) {
			// Another concurrent run may have won the rename.
			if (!existsSync(entry)) throw error;
			rmSync(temp, { recursive: true, force: true });
		}
	} catch (error) {
		rmSync(temp, { recursive: true, force: true });
		throw error;
	}
	return cesiumRoot(version, cache);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const root = ensureCesium();
	console.log(root);
}
