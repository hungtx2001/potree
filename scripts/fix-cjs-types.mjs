/**
 * Post-build: emit CommonJS type declarations alongside the ESM ones.
 *
 * TypeScript resolves `./foo.cjs` to `foo.d.cts` in a require context, but a
 * `.d.cts` that re-exports `./foo.js` would point CJS consumers at ESM
 * declarations (attw "FalseESM"). So each `*.d.ts` is copied to `*.d.cts`
 * with its relative `.js` specifiers rewritten to `.cjs`.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// `URL.pathname` keeps a leading slash before the drive letter on Windows
// ("/D:/repo/dist/"), and `join` then produces "D:\\D:\\repo\\dist".
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));

async function walk(dir) {
	const entries = await readdir(dir, { withFileTypes: true });
	const files = [];
	for (const entry of entries) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await walk(path)));
		} else if (entry.name.endsWith('.d.ts')) {
			files.push(path);
		}
	}
	return files;
}

const files = await walk(DIST);
for (const file of files) {
	const source = await readFile(file, 'utf8');
	const rewritten = source.replace(
		/(from\s*['"]|import\s*\(\s*['"])(\.{1,2}\/[^'"]+)\.js(['"])/g,
		'$1$2.cjs$3'
	);
	await writeFile(file.replace(/\.d\.ts$/, '.d.cts'), rewritten);
}

// Vite's CJS shim for import.meta.url calls require("url").pathToFileURL(__filename),
// which makes a browser-targeted Webpack/Next bundle fail to resolve the Node builtin.
// The runtime only needs a module directory when document.currentScript is absent,
// and browser consumers can call runtime.setScriptPath()/setResourcePath(); replace
// the Node-only expression with an empty string.
const cjsFiles = (await walk(DIST)).length
	? (await readdir(DIST, { recursive: true }))
		.filter((name) => typeof name === 'string' && name.endsWith('.cjs'))
		.map((name) => join(DIST, name))
	: [];
let stripped = 0;
for (const file of cjsFiles) {
	const source = await readFile(file, 'utf8');
	if (!source.includes('require("url")')) continue;
	const rewritten = source
		.replaceAll(
			'require("url").pathToFileURL(__filename).href',
			'"file://" + (typeof __dirname === "string" ? __dirname : "") + "/core.cjs"'
		)
		.replace(/require\("url"\)\.pathToFileURL\(__dirname\+"\/?([^"]+)"\)\.href/g, 'new URL("$1", document.baseURI).href');
	await writeFile(file, rewritten);
	stripped++;
}

console.log(`[fix-cjs-types] wrote ${files.length} .d.cts files; stripped Node url shim in ${stripped} .cjs files`);
