/**
 * Client-only runtime helpers for `CesiumPotreeOverlay`.
 *
 * Kept separate from the React component so the frame-loop contract and
 * cancellable point cloud loading can be tested without rendering.
 */

export interface CesiumPostRender {
	addEventListener(listener: () => void): void;
	removeEventListener(listener: () => void): void;
}

/** Structural lookup for `cesiumViewer.scene.postRender` (no Cesium import). */
export function getCesiumPostRender(value: unknown): CesiumPostRender | null {
	if (typeof value !== 'object' || value === null) return null;
	const scene = 'scene' in value ? value.scene : undefined;
	if (typeof scene !== 'object' || scene === null || !('postRender' in scene)) return null;
	const postRender = scene.postRender;
	if (typeof postRender !== 'object' || postRender === null) return null;
	if (
		!('addEventListener' in postRender) || typeof postRender.addEventListener !== 'function' ||
		!('removeEventListener' in postRender) || typeof postRender.removeEventListener !== 'function'
	) {
		return null;
	}
	// Runtime shape checked above; Cesium's Event is structurally this.
	return postRender as CesiumPostRender;
}

/**
 * Drive a Potree render tick from Cesium's `scene.postRender` (preferred) or a
 * requestAnimationFrame fallback. Returns an idempotent disposer.
 */
export function connectCesiumFrameLoop(cesiumViewer: unknown, tick: () => void): () => void {
	let disposed = false;
	const postRender = getCesiumPostRender(cesiumViewer);

	if (postRender) {
		const handler = () => {
			if (!disposed) tick();
		};
		postRender.addEventListener(handler);
		return () => {
			if (disposed) return;
			disposed = true;
			postRender.removeEventListener(handler);
		};
	}

	if (typeof requestAnimationFrame !== 'function') {
		return () => {};
	}

	let handle = requestAnimationFrame(function loop() {
		handle = requestAnimationFrame(loop);
		if (!disposed) tick();
	});

	return () => {
		if (disposed) return;
		disposed = true;
		cancelAnimationFrame(handle);
	};
}

export interface OverlayViewerLike {
	scene: {
		addPointCloud(pointcloud: unknown): void;
		removePointCloud?(pointcloud: unknown): void;
	};
	fitToScreen?(): void;
}

export interface OverlayLoadResult {
	pointcloud?: unknown;
}

export interface LoadOverlayPointCloudsOptions {
	viewer: OverlayViewerLike;
	urls: string[];
	loader: (url: string, name?: string) => Promise<OverlayLoadResult>;
	isCancelled: () => boolean;
	onLoaded?: (pointcloud: unknown) => void;
	onError?: (error: unknown, url: string) => void;
}

/**
 * Load overlay point clouds and add them to the scene only after the effect is
 * still current. Core `loadPointCloud` is used instead of `viewer.loadPointCloud`
 * because the Viewer adds to the scene before a caller can cancel.
 */
export async function loadOverlayPointClouds(options: LoadOverlayPointCloudsOptions): Promise<void> {
	for (const url of options.urls) {
		try {
			const name = url.split('/').filter(Boolean).pop() || 'pointcloud';
			const result = await options.loader(url, name);
			if (options.isCancelled()) {
				// The overlay was detached while loading; release the unowned tree.
				const pointcloud = result?.pointcloud;
				if (pointcloud && typeof pointcloud === 'object' && 'dispose' in pointcloud && typeof pointcloud.dispose === 'function') {
					pointcloud.dispose();
				}
				return;
			}
			if (!result?.pointcloud) continue;

			options.viewer.scene.addPointCloud(result.pointcloud);
			options.onLoaded?.(result.pointcloud);
			options.viewer.fitToScreen?.();
		} catch (error) {
			if (options.isCancelled()) return;
			console.error(`[CesiumPotreeOverlay] Failed to load ${url}:`, error);
			options.onError?.(error, url);
		}
	}
}
