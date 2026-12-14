/**
 * `potree/cesium` intentionally re-exports the React overlay together with the
 * core `CesiumControls`. React is an optional peer; consumers that only need
 * camera math can import `CesiumControls` from `potree/core` instead. All DOM
 * and WebGL access happens inside React effects, so this entry is import-safe
 * in SSR/Node (the Cesium library itself is injected, never read from globals).
 */
export { CesiumControls } from '../core/navigation/CesiumControls.js';
export type {
	CesiumProjection,
	CesiumLibLike,
	CesiumCameraLike,
	CesiumViewerLike,
	CesiumCameraFrame,
	CesiumCameraFrameScratch,
} from '../core/navigation/CesiumControls.js';
export { CesiumPotreeOverlay } from '../react/CesiumPotreeOverlay.js';
export type { CesiumPotreeOverlayProps } from '../react/CesiumPotreeOverlay.js';
