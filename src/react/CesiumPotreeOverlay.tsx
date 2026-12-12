import React, { useEffect, useRef, useState } from 'react';
import { Viewer } from '../viewer/viewer.js';
import type { CesiumProjectionOptions } from '../viewer/viewer.js';
import { loadPointCloud } from '../core/index.js';
import { connectCesiumFrameLoop, loadOverlayPointClouds } from './cesiumOverlayRuntime.js';
import type {
	CesiumControls,
	CesiumLibLike,
	CesiumProjection,
} from '../core/navigation/CesiumControls.js';

export interface CesiumPotreeOverlayProps {
	cesiumViewer: unknown;
	/** Projection between the point cloud CRS and WGS84 lon/lat. */
	projection: CesiumProjection;
	/** Optional CRS override; nothing is rewritten when omitted. */
	projectionOptions?: CesiumProjectionOptions;
	/** Injected Cesium library (no `window.Cesium`). */
	cesiumLib?: CesiumLibLike;
	pointCloudUrls?: string[];
	className?: string;
	style?: React.CSSProperties;
	onViewerReady?: (viewer: Viewer, cesiumControls: CesiumControls | null) => void;
	onError?: (error: unknown) => void;
	children?: React.ReactNode;
}

/**
 * Potree canvas layered over a Cesium globe. The overlay is client-only: all
 * DOM/WebGL work happens in effects, so importing `potree/cesium` in Node/SSR
 * has no side effects.
 *
 * The Viewer is created with `useDefaultRenderLoop: false`; this component
 * drives `viewer.update()/render()` from Cesium's `scene.postRender` (preferred,
 * stays in lockstep with Cesium's camera) or a requestAnimationFrame fallback.
 * Both subscriptions are disposed on unmount/re-attach.
 */
export const CesiumPotreeOverlay: React.FC<CesiumPotreeOverlayProps> = ({
	cesiumViewer,
	projection,
	projectionOptions,
	cesiumLib,
	pointCloudUrls,
	className = '',
	style,
	onViewerReady,
	onError,
	children,
}) => {
	const containerRef = useRef<HTMLDivElement>(null);
	const viewerRef = useRef<Viewer | null>(null);
	const loadedRef = useRef<any[]>([]);
	const callbacksRef = useRef({ onViewerReady, onError });
	callbacksRef.current = { onViewerReady, onError };
	const [viewerInstance, setViewerInstance] = useState<Viewer | null>(null);

	useEffect(() => {
		const container = containerRef.current;
		if (!container || !cesiumViewer) return;

		let viewer: Viewer;
		try {
			viewer = new Viewer(container, {
				useDefaultRenderLoop: false, // Cesium drives the render loop
			});
		} catch (error) {
			callbacksRef.current.onError?.(error);
			return;
		}

		viewerRef.current = viewer;
		const cesiumControls = viewer.setCesiumViewer(
			cesiumViewer,
			projection,
			cesiumLib,
			projectionOptions
		);

		// The Viewer's own loop is disabled, so drive it from Cesium (or RAF).
		const disconnectFrameLoop = connectCesiumFrameLoop(cesiumViewer, () => {
			if (viewerRef.current !== viewer) return;
			viewer.update(viewer.clock.getDelta(), performance.now());
			viewer.render();
		});

		setViewerInstance(viewer);
		callbacksRef.current.onViewerReady?.(viewer, cesiumControls);

		return () => {
			disconnectFrameLoop();

			loadedRef.current = [];
			if (viewerRef.current === viewer) {
				viewerRef.current = null;
			}
			try {
				viewer.destroy();
			} catch (error) {
				console.warn('[CesiumPotreeOverlay] Cleanup warning:', error);
			}
		};
	}, [cesiumViewer, projection, cesiumLib, projectionOptions]);

	// Point cloud URLs are applied without recreating the Viewer.
	useEffect(() => {
		const viewer = viewerInstance;
		if (!viewer) return;

		const urls = pointCloudUrls ?? [];
		let cancelled = false;

		void loadOverlayPointClouds({
			viewer,
			urls,
			loader: loadPointCloud,
			isCancelled: () => cancelled || viewerRef.current !== viewer,
			onLoaded: (pointcloud) => loadedRef.current.push(pointcloud),
			onError: (error) => callbacksRef.current.onError?.(error),
		});

		return () => {
			cancelled = true;
			for (const pointcloud of loadedRef.current) {
				viewer.scene?.removePointCloud?.(pointcloud);
			}
			loadedRef.current = [];
		};
	}, [viewerInstance, pointCloudUrls]);

	return (
		<div
			ref={containerRef}
			className={`potree_container potree-cesium-overlay ${className}`}
			style={{
				position: 'absolute',
				top: 0,
				left: 0,
				width: '100%',
				height: '100%',
				pointerEvents: 'none', // Cesium receives mouse interaction
				overflow: 'hidden',
				zIndex: 2,
				...style,
			}}
		>
			{children && (
				<div
					className="potree-cesium-overlay-children"
					style={{ position: 'relative', width: '100%', height: '100%', pointerEvents: 'none' }}
				>
					{React.Children.map(children, (child) => {
						if (React.isValidElement(child)) {
							const element = child as React.ReactElement<Record<string, unknown>>;
							const childStyle = element.props.style;
							const style = (childStyle && typeof childStyle === 'object')
								? childStyle as React.CSSProperties
								: {};
							return React.cloneElement(element, {
								...element.props,
								viewer: viewerInstance,
								style: { ...style, pointerEvents: 'auto' },
							});
						}
						return child;
					})}
				</div>
			)}
		</div>
	);
};
