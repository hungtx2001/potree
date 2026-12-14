import { WorkerPool } from './WorkerPool.js';
import { LRU } from './LRU.js';

export const workerPool = new WorkerPool();
export const lru = new LRU();

function trimTrailingSlash(url: string): string {
	return url.endsWith('/') ? url.slice(0, -1) : url;
}

// Directory of this module in the built package: dist/ for dist/core.js.
function moduleDirectory(url: string | undefined): string {
	if (!url) return '';
	try {
		// Plain string slicing: bundlers must not treat this as an asset URL
		// (Webpack/Next fail on `new URL(".", import.meta.url)`).
		const clean = url.split('?')[0].split('#')[0];
		return trimTrailingSlash(clean.slice(0, clean.lastIndexOf('/')));
	} catch {
		return '';
	}
}

let defaultScriptPath = '';
const currentScript = typeof document !== 'undefined' ? document.currentScript : null;
if (currentScript && 'src' in currentScript && currentScript.src) {
	defaultScriptPath = trimTrailingSlash(moduleDirectory(currentScript.src));
} else if (typeof import.meta !== 'undefined' && import.meta.url) {
	defaultScriptPath = moduleDirectory(import.meta.url);
}

// The tarball ships assets at `<package>/resources`, i.e. one level above
// `dist/`. The source tree keeps them three levels above
// `src/core/runtime/runtime.ts`, so `npm run dev` examples resolve without a
// manual override. Bundlers that inline the module into their own chunk must
// still call `runtime.setResourcePath(...)` (documented in the package README).
const defaultResourcePath = defaultScriptPath
	? defaultScriptPath.endsWith('/src/core/runtime')
		? `${defaultScriptPath}/../../../resources`
		: `${defaultScriptPath}/../resources`
	: '';

export const version = {
	major: 2,
	minor: 0,
	suffix: '.0-alpha.1',
};

export interface RuntimeConfig {
	workerPool: WorkerPool;
	lru: LRU;
	version: typeof version;
	numNodesLoading: number;
	maxNodesLoading: number;
	pointBudget: number;
	uploadBudgetMs: number;
	pointLoadLimit: number;
	framenumber: number;
	debug: Record<string, unknown>;
	measureTimings: boolean;
	scriptPath: string;
	resourcePath: string;
	setScriptPath: (p: string) => void;
	setResourcePath: (p: string) => void;
}

export const runtime: RuntimeConfig = {
	workerPool,
	lru,
	version,
	numNodesLoading: 0,
	maxNodesLoading: 4,
	pointBudget: 1_000_000,
	uploadBudgetMs: 5,
	get pointLoadLimit() {
		return lru.pointLoadLimit;
	},
	set pointLoadLimit(v: number) {
		lru.pointLoadLimit = v;
	},
	framenumber: 0,
	debug: {},
	measureTimings: false,
	scriptPath: defaultScriptPath,
	resourcePath: defaultResourcePath,
	setScriptPath(p: string) {
		this.scriptPath = trimTrailingSlash(p);
	},
	setResourcePath(p: string) {
		this.resourcePath = trimTrailingSlash(p);
	},
};

/**
 * Worker registry. Loaders ask for logical names; each factory points at a
 * worker module so Vite emits (and rewrites) the bundled worker asset. The
 * `typeof Worker` guard keeps `potree/core` importable in Node; consumers can
 * still override with setWorkerUrl/registerWorkerFactory at any time.
 */
if (typeof Worker !== 'undefined') {
	workerPool.registerWorkerFactory('DecoderWorker', () =>
		new Worker(new URL('../../workers/DecoderWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('DecoderWorker_brotli', () =>
		new Worker(new URL('../../workers/DecoderWorker_brotli.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('BinaryDecoderWorker', () =>
		new Worker(new URL('../../workers/BinaryDecoderWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('EptBinaryDecoderWorker', () =>
		new Worker(new URL('../../workers/EptBinaryDecoderWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('EptLaszipDecoderWorker', () =>
		new Worker(new URL('../../workers/EptLaszipDecoderWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('EptZstandardDecoderWorker', () =>
		new Worker(new URL('../../workers/EptZstandardDecoderWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('LASDecoderWorker', () =>
		new Worker(new URL('../../workers/LASDecoderWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('LASLAZWorker', () =>
		new Worker(new URL('../../workers/LASLAZWorker.ts', import.meta.url), { type: 'module' }));
	workerPool.registerWorkerFactory('DEMWorker', () =>
		new Worker(new URL('../../workers/DEMWorker.ts', import.meta.url), { type: 'module' }));
}
