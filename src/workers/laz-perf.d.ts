declare module 'laz-perf' {
	import type { LazPerf } from 'laz-perf/lib/laz-perf';
	export function createLazPerf(moduleOverrides?: { locateFile?: (path: string, scriptDirectory?: string) => string }): Promise<LazPerf>;
}
