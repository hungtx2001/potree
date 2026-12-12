/**
 * Typed view of the worker global. The DOM lib does not declare
 * DedicatedWorkerGlobalScope, and `postMessage`'s window overload requires a
 * targetOrigin, so workers go through this single boundary instead of
 * `@ts-nocheck` or inline casts at every call site.
 */
export interface WorkerGlobalLike {
	onmessage: ((event: MessageEvent) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
	postMessage(message: unknown, transfer?: Transferable[]): void;
}

export function workerScope(): WorkerGlobalLike {
	// In a worker bundle globalThis is the DedicatedWorkerGlobalScope.
	return globalThis as unknown as WorkerGlobalLike;
}
