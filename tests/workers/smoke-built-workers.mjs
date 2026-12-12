/**
 * Smoke test for the built worker assets in dist/assets.
 *
 * Vite emits each worker as a self-contained IIFE with all dependencies and
 * WASM inlined as data: URIs, so it can be evaluated in a Node vm without a
 * browser or extra packages. This proves the emitted assets execute and decode
 * the real fixtures; it does not verify browser CSP or cross-origin behavior.
 *
 *   node tests/workers/smoke-built-workers.mjs
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { Las } from 'copc';

const root = new URL('../../', import.meta.url);
const distAssets = new URL('dist/assets/', root);

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

function fixture(path) {
	const buffer = readFileSync(new URL(path, root));
	return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function json(path) {
	return JSON.parse(readFileSync(new URL(path, root), 'utf8'));
}

function findAsset(prefix) {
	const file = readdirSync(distAssets).find((name) => name.startsWith(prefix) && name.endsWith('.js'));
	assert(file, `missing built asset ${prefix}*.js (run "npx vite build" first)`);
	return fileURLToPath(new URL(file, distAssets));
}

/** Evaluate a built worker and collect postMessage calls. */
function loadWorker(prefix) {
	const file = findAsset(prefix);
	const messages = [];
	let wake = null;

	const context = {
		console,
		WebAssembly,
		Uint8Array,
		Int8Array,
		Uint16Array,
		Int16Array,
		Uint32Array,
		Int32Array,
		Float32Array,
		Float64Array,
		ArrayBuffer,
		DataView,
		Math,
		Date,
		Error,
		TypeError,
		TextDecoder,
		TextEncoder,
		URL,
		Blob,
		performance,
		setTimeout,
		clearTimeout,
		fetch: globalThis.fetch,
		importScripts: () => {},
		location: { href: 'http://localhost/' },
		atob: (value) => Buffer.from(value, 'base64').toString('binary'),
		btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
		postMessage(message) {
			messages.push(message);
			wake?.();
		},
	};
	context.globalThis = context;
	context.self = context;

	vm.createContext(context);
	vm.runInContext(readFileSync(file, 'utf8'), context, { filename: file });
	assert(typeof context.onmessage === 'function', `${prefix}: no onmessage handler installed`);

	return {
		send(data) {
			context.onmessage({ data });
		},
		next(timeoutMs = 20000) {
			if (messages.length > 0) return Promise.resolve(messages.shift());
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					wake = null;
					reject(new Error(`${prefix}: timed out waiting for a response`));
				}, timeoutMs);
				wake = () => {
					clearTimeout(timer);
					wake = null;
					resolve(messages.shift());
				};
			});
		},
	};
}

function decodeHeader(fileBuffer) {
	const bytes = new Uint8Array(fileBuffer);
	return Las.Header.parse(bytes);
}

async function withVlr(fileBuffer) {
	const compressed = new Uint8Array(fileBuffer);
	const header = Las.Header.parse(compressed);
	const get = async (begin, end) => new Uint8Array(fileBuffer, begin, end - begin);
	const vlrs = await Las.Vlr.walk(get, header);
	let eb = [];
	const vlr = Las.Vlr.find(vlrs, 'LASF_Spec', 4);
	if (vlr) eb = Las.ExtraBytes.parse(await Las.Vlr.fetch(get, vlr));
	return { header, eb };
}

async function main() {
	if (!existsSync(distAssets)) {
		console.log('SKIP: dist/assets not built');
		return;
	}

	console.log('worker asset smoke test');

	// EPT binary
	{
		const ept = json('pointclouds/lion_takanawa_ept_bin/ept.json');
		const worker = loadWorker('EptBinaryDecoderWorker-');
		worker.send({
			buffer: fixture('pointclouds/lion_takanawa_ept_bin/ept-data/0-0-0-0.bin'),
			schema: ept.schema,
			mins: ept.bounds.slice(0, 3),
		});
		const result = await worker.next();
		assert(!result.error, `EptBinaryDecoderWorker: ${result.error}`);
		assert(result.numPoints === 35091, `EptBinaryDecoderWorker: ${result.numPoints} points`);
		const positions = new Float32Array(result.position);
		assert(Math.abs(positions[0] - 4.466) < 0.001, 'EptBinaryDecoderWorker: first x');
		console.log('PASS EptBinaryDecoderWorker', result.numPoints, 'points');
	}

	// EPT zstandard (WASM inlined in the worker)
	{
		const ept = json('pointclouds/lion_takanawa_ept_zst/ept.json');
		const worker = loadWorker('EptZstandardDecoderWorker-');
		worker.send({
			buffer: fixture('pointclouds/lion_takanawa_ept_zst/ept-data/0-0-0-0.zst'),
			schema: ept.schema,
			mins: ept.bounds.slice(0, 3),
		});
		const result = await worker.next();
		assert(!result.error, `EptZstandardDecoderWorker: ${result.error}`);
		assert(result.numPoints > 30000, `EptZstandardDecoderWorker: ${result.numPoints} points`);
		console.log('PASS EptZstandardDecoderWorker', result.numPoints, 'points');
	}

	// EPT laszip
	{
		const ept = json('pointclouds/lion_takanawa_ept_laz/ept.json');
		const compressed = fixture('pointclouds/lion_takanawa_ept_laz/ept-data/0-0-0-0.laz');
		const { header, eb } = await withVlr(compressed);
		const worker = loadWorker('EptLaszipDecoderWorker-');
		worker.send({
			isFullFile: true,
			compressed,
			header,
			eb,
			pointCount: header.pointCount,
			nodemin: ept.bounds.slice(0, 3),
		});
		const result = await worker.next();
		assert(!result.error, `EptLaszipDecoderWorker: ${result.error}`);
		assert(new Float32Array(result.position).length / 3 === 35091, 'EptLaszipDecoderWorker: point count');
		console.log('PASS EptLaszipDecoderWorker', 35091, 'points');
	}

	// LASLAZ full protocol
	{
		const worker = loadWorker('LASLAZWorker-');
		worker.send({ type: 'open', arraybuffer: fixture('pointclouds/lion_takanawa_laz/data/r0.laz') });
		const opened = await worker.next();
		assert(opened.status === 1, `LASLAZWorker open: ${opened.details}`);

		worker.send({ type: 'header' });
		const header = await worker.next();
		assert(header.status === 1 && header.header.pointsCount === 5020, 'LASLAZWorker header');

		worker.send({ type: 'read', count: 10, skip: 1 });
		const read = await worker.next();
		assert(read.status === 1 && read.count === 10, 'LASLAZWorker read count');
		assert(read.buffer.byteLength === 10 * 26, 'LASLAZWorker read byte length');
		assert(read.hasMoreData === true, 'LASLAZWorker read hasMoreData');

		worker.send({ type: 'close' });
		const closed = await worker.next();
		assert(closed.status === 1, 'LASLAZWorker close');
		console.log('PASS LASLAZWorker open/header/read/close');
	}

	// LAS point decoder
	{
		const file = fixture('pointclouds/lion_takanawa_las/data/r0.las');
		const header = decodeHeader(file);
		const worker = loadWorker('LASDecoderWorker-');
		worker.send({
			buffer: file.slice(header.pointDataOffset, header.pointDataOffset + 10 * header.pointDataRecordLength),
			numPoints: 10,
			pointSize: header.pointDataRecordLength,
			pointFormatID: header.pointDataRecordFormat,
			scale: header.scale,
			offset: header.offset,
			mins: [0, 0, 0],
		});
		const result = await worker.next();
		assert(!result.error, `LASDecoderWorker: ${result.error}`);
		const positions = new Float32Array(result.position);
		assert(Math.abs(positions[0] + 2.146) < 0.001, 'LASDecoderWorker: first x');
		assert(new Uint8Array(result.color)[3] === 255, 'LASDecoderWorker: alpha');
		console.log('PASS LASDecoderWorker', 10, 'points');
	}

	// DEM
	{
		const worker = loadWorker('DEMWorker-');
		worker.send({
			boundingBox: { min: [0, 0, 0], max: [2, 2, 2] },
			position: new Float32Array([1, 1, 5]).buffer,
		});
		const result = await worker.next();
		assert(!result.error, `DEMWorker: ${result.error}`);
		assert(result.dem.width === 64 && result.dem.height === 64, 'DEMWorker dimensions');
		console.log('PASS DEMWorker');
	}

	console.log('all built worker assets executed');
}

main().catch((error) => {
	console.error('FAIL', error);
	process.exit(1);
});
