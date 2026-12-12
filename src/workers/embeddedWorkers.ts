/**
 * In-memory Blob worker factories.
 *
 * The Blob source is generated from the same pure decoders the bundled workers
 * import (`potree/decodePotreePoints.ts`, `potree/decodeBinaryPoints.ts`) via
 * Function#toString(); there is no second copy of the decode logic. This is a
 * fallback for environments where a bundled worker URL cannot be constructed;
 * CSP policies that forbid `blob:` workers must register a worker factory or URL
 * (workerPool.registerWorkerFactory / setWorkerUrl) instead.
 *
 * Caveat: Function#toString() survives Vite/esbuild minification because the
 * functions are self-contained, but not aggressive transforms that inject
 * module-scope helpers. If that ever changes, prefer the bundled worker.
 */
import { decodePotreePoints } from './potree/decodePotreePoints.js';
import { decodeBinaryPoints } from './potree/decodeBinaryPoints.js';

let decoderBlobUrl: string | null = null;
let binaryDecoderBlobUrl: string | null = null;

export function buildEmbeddedDecoderSource(): string {
	return buildSource(decodePotreePoints);
}

export function buildEmbeddedBinaryDecoderSource(): string {
	return buildSource(decodeBinaryPoints);
}

function buildSource(decode: (data: never) => { message: unknown; transferables: ArrayBuffer[] }): string {
	return `"use strict";
const decode = ${decode.toString()};
self.onmessage = function (event) {
	try {
		const result = decode(event.data);
		self.postMessage(result.message, result.transferables);
	} catch (error) {
		self.postMessage({ error: error && error.message ? error.message : String(error) });
	}
};
`;
}

export function createBlobDecoderWorker(): Worker | null {
	if (typeof Blob === 'undefined' || typeof Worker === 'undefined') return null;
	try {
		if (!decoderBlobUrl) {
			const blob = new Blob([buildEmbeddedDecoderSource()], { type: 'application/javascript' });
			decoderBlobUrl = URL.createObjectURL(blob);
		}
		return new Worker(decoderBlobUrl);
	} catch (e) {
		console.warn('[Potree] Could not create Blob worker fallback:', e);
		return null;
	}
}

export function createBlobBinaryDecoderWorker(): Worker | null {
	if (typeof Blob === 'undefined' || typeof Worker === 'undefined') return null;
	try {
		if (!binaryDecoderBlobUrl) {
			const blob = new Blob([buildEmbeddedBinaryDecoderSource()], { type: 'application/javascript' });
			binaryDecoderBlobUrl = URL.createObjectURL(blob);
		}
		return new Worker(binaryDecoderBlobUrl);
	} catch (e) {
		console.warn('[Potree] Could not create BinaryDecoderWorker Blob worker fallback:', e);
		return null;
	}
}
