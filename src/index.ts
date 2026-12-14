import './styles/theme.css';
import './styles/potree.css';

// Core engine (pure headless WebGL, Shaders, Octree, Loaders, Tools, Navigation)
export * from "./core/index.js";

// Viewer subsystem & UI
export * from "./viewer/index.js";

import "./core/utils/CameraExtensions.js";
import { runtime, workerPool, lru } from "./core/runtime/runtime.js";

export { workerPool, lru, runtime };

export const version = runtime.version;
export const debug = runtime.debug;

// Mutable runtime counters/paths live on `runtime` (`runtime.pointBudget`,
// `runtime.numNodesLoading`, `runtime.resourcePath`, ...). The old top-level
// `pointBudget`/`framenumber`/... bindings were snapshots taken at import and
// never observed later updates, so they are not re-exported here.
