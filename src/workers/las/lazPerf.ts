/**
 * Single laz-perf (WASM) instance per worker, resolving the binary through the
 * package instead of an implicit `laz-perf.wasm` fetch relative to the worker.
 * Vite library builds inline `?url` assets as data: URIs, so the bundled worker
 * carries the WASM and needs no extra file or scriptPath.
 */
import { createLazPerf } from 'laz-perf';
import type { LazPerf } from 'laz-perf/lib/laz-perf';
import lazPerfWasmUrl from 'laz-perf/lib/web/laz-perf.wasm?url';

let lazPerfPromise: Promise<LazPerf> | null = null;

// In Node/Vitest the emscripten node build locates its own laz-perf.wasm via
// __dirname. Browser worker bundles need the emitted/inlined URL instead.
const nodeProcess = (globalThis as { process?: { versions?: { node?: string } } }).process;
const useDefaultWasmResolution =
	typeof nodeProcess?.versions?.node === 'string' &&
	typeof document === 'undefined' &&
	!('importScripts' in globalThis);

export function getLazPerf(): Promise<LazPerf> {
	if (!lazPerfPromise) {
		lazPerfPromise = createLazPerf(
			useDefaultWasmResolution ? undefined : { locateFile: () => lazPerfWasmUrl },
		);
		lazPerfPromise.catch(() => {
			lazPerfPromise = null;
		});
	}
	return lazPerfPromise;
}
