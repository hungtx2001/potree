import { runtime } from '../runtime/runtime.js';

/**
 * Mark a node as failed and release its loading slot. Loaders call this from
 * worker error handlers so a broken worker never leaves the node pending.
 */
export function failNodeLoading(node: { loading?: boolean; loaded?: boolean; name?: string; error?: Error; onLoadError?: (error: Error) => void }, error: unknown): void {
	const reason = error instanceof Error ? error : new Error(String(error));

	// A node aborted or destroyed while a request was in flight has already released
	// its slot; an error from that stale request must not release another node's slot.
	const wasLoading = node.loading === true;
	node.loading = false;
	node.loaded = false;
	node.error = reason;
	if (wasLoading) {
		runtime.numNodesLoading = Math.max(0, runtime.numNodesLoading - 1);
	}

	try {
		node.onLoadError?.(reason);
	} catch (callbackError) {
		console.error('[Potree] node.onLoadError threw:', callbackError);
	}

	if (typeof node.name === 'string' && node.name.length > 0) {
		console.error(`[Potree] failed to load node ${node.name}:`, reason);
	} else {
		console.error('[Potree] failed to load node:', reason);
	}
}
