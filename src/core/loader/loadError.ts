import { runtime } from '../runtime/runtime.js';

/**
 * Mark a node as failed and release its loading slot. Loaders call this from
 * worker error handlers so a broken worker never leaves the node pending.
 */
export function failNodeLoading(node: { loading?: boolean; loaded?: boolean; name?: string; error?: Error; onLoadError?: (error: Error) => void }, error: unknown): void {
	const reason = error instanceof Error ? error : new Error(String(error));

	node.loading = false;
	node.loaded = false;
	node.error = reason;
	runtime.numNodesLoading = Math.max(0, runtime.numNodesLoading - 1);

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
