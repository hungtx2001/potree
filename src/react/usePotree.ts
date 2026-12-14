import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PotreeStore } from '../viewer/store/PotreeStore.js';
import { Viewer } from '../viewer/viewer.js';
import { loadPointCloud } from '../core/index.js';

/**
 * React hook to reactively subscribe to PotreeStore state.
 * The selector is read through a ref so an inline selector does not resubscribe
 * or return a stale snapshot.
 */
export function usePotreeStore<T = any>(
	store: PotreeStore | undefined | null,
	selector: (state: any) => T = (s) => s
): T {
	const selectorRef = useRef(selector);
	const cacheRef = useRef<{ store: PotreeStore; state: any; value: T } | null>(null);
	if (selectorRef.current !== selector) {
		selectorRef.current = selector;
		cacheRef.current = null;
	}

	const getSnapshot = useCallback(() => {
		if (!store) return undefined as any;
		const state = store.getState();
		const cache = cacheRef.current;
		if (!cache || cache.store !== store || cache.state !== state) {
			cacheRef.current = { store, state, value: selectorRef.current(state) };
		}
		return cacheRef.current!.value;
	}, [store]);

	const subscribe = useCallback(
		(callback: () => void) => {
			if (!store) return () => {};
			return store.subscribe(callback);
		},
		[store]
	);

	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export interface UsePotreeOptions {
	pointcloudUrl?: string;
	pointcloudName?: string;
	onViewerReady?: (viewer: Viewer) => void;
	onPointcloudLoaded?: (pointcloud: any) => void;
	onError?: (error: unknown) => void;
}

export interface UsePotreeResult {
	viewer: Viewer | null;
	isReady: boolean;
	pointcloud: any;
	/** Destroy the viewer immediately. Stable across renders; safe to call twice. */
	destroy: () => void;
}

/**
 * Create one Potree Viewer per mounted container.
 *
 * - The effect is keyed on the container element, not on the options object, so
 *   option changes never recreate the Viewer.
 * - All callbacks are read through a ref, so async loads invoke the latest ones.
 * - The point cloud load is cancellable: a URL change or unmount drops the
 *   result instead of updating state after unmount.
 * - React 19 StrictMode runs setup -> cleanup -> setup; cleanup fully destroys
 *   the first Viewer, so exactly one canvas/ResizeObserver survives.
 */
export function usePotree(
	containerRef: React.RefObject<HTMLElement | null>,
	options: UsePotreeOptions = {}
): UsePotreeResult {
	const viewerRef = useRef<Viewer | null>(null);
	const loadedPointcloudRef = useRef<any>(null);
	const mountedRef = useRef(false);
	const optionsRef = useRef(options);
	optionsRef.current = options;

	const [viewer, setViewer] = useState<Viewer | null>(null);
	const [isReady, setIsReady] = useState(false);
	const [pointcloud, setPointcloud] = useState<any>(null);

	// Declared before the create effect so cleanup runs first on real unmount.
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		const target = containerRef.current;
		if (!target) return;

		let instance: Viewer;
		try {
			instance = new Viewer(target);
		} catch (error) {
			console.error('[usePotree] Failed to create Viewer:', error);
			optionsRef.current.onError?.(error);
			return;
		}

		viewerRef.current = instance;
		if (mountedRef.current) {
			setViewer(instance);
			setIsReady(true);
		}
		optionsRef.current.onViewerReady?.(instance);

		return () => {
			if (viewerRef.current === instance) {
				viewerRef.current = null;
			}
			loadedPointcloudRef.current = null;
			try {
				instance.destroy();
			} catch (error) {
				console.warn('[usePotree] Cleanup warning:', error);
			}
			if (mountedRef.current) {
				setViewer(null);
				setIsReady(false);
				setPointcloud(null);
			}
		};
	}, [containerRef]);

	// Load/replace the point cloud without recreating the Viewer.
	useEffect(() => {
		if (!viewer) return;

		const url = optionsRef.current.pointcloudUrl;
		const scene = viewer.scene;

		const loaded = loadedPointcloudRef.current;
		if (loaded && scene) {
			scene.removePointCloud?.(loaded);
			loadedPointcloudRef.current = null;
			if (mountedRef.current) setPointcloud(null);
		}

		if (!url) return;

		let cancelled = false;
		const controller = new AbortController();
		const name = optionsRef.current.pointcloudName || 'pointcloud';

		loadPointCloud(url, name, undefined, { signal: controller.signal })
			.then((result) => {
				if (cancelled || viewerRef.current !== viewer) {
					// The load outlived this effect/viewer; no scene owns the cloud, so
					// release its tree instead of leaking the fetched nodes.
					result.pointcloud?.dispose?.();
					return;
				}
				if (!result.pointcloud) return;

				scene.addPointCloud(result.pointcloud);
				viewer.fitToScreen?.();
				loadedPointcloudRef.current = result.pointcloud;

				if (mountedRef.current) {
					setPointcloud(result.pointcloud);
				}
				optionsRef.current.onPointcloudLoaded?.(result.pointcloud);
			})
			.catch((error) => {
				if (cancelled) return;
				console.error('[usePotree] Failed to load point cloud:', error);
				optionsRef.current.onError?.(error);
			});

		return () => {
			cancelled = true;
			controller.abort();
		};
	}, [viewer, options.pointcloudUrl]);

	const destroy = useCallback(() => {
		const instance = viewerRef.current;
		viewerRef.current = null;
		loadedPointcloudRef.current = null;
		instance?.destroy();
		if (mountedRef.current) {
			setViewer(null);
			setIsReady(false);
			setPointcloud(null);
		}
	}, []);

	return { viewer, isReady, pointcloud, destroy };
}
