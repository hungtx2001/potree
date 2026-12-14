# Lifecycle and resource ownership

## Viewer

`new Viewer(container)` creates the renderer/canvas, resize observer, input handler, tools,
and starts the animation loop. `destroy()` is idempotent and:

- stops the animation loop;
- cancels active insertions;
- removes canvas/window/document listeners and the resize observer;
- destroys owned profile window/controller;
- disposes point clouds and annotation resources;
- releases the WebGL context where the browser supports it;
- removes the `.potree_container` class only if the viewer added it.

After `destroy()`, methods are no-ops or throw intentionally. Async callbacks that resolve
later must check the destroyed flag; React `usePotree` aborts its pending metadata request
and disposes a late result.

## Scene

`Viewer.setScene()`:

1. dispatches `cancel_insertions` **before** swapping;
2. clears `inputHandler.drag` so the old scene cannot be mutated;
3. swaps the scene and dispatches `scene_changed` with `oldScene`.

Tools update scene listeners in `onSceneChange`. The React toolbar drops its own pending
insertion against the scene that owned it. A tool callback that finishes after the swap has
already been cancelled.

## Point cloud / octree

`PointCloudOctreeGeometryNode.dispose()` is **eviction**: releases geometry/scene node and
loaded flags but keeps the node reloadable. `destroy()` is terminal and makes `load()`
refuse. `PointCloudOctree.dispose()` calls `destroy()`, removes every reachable node from
the LRU, and `forgetPointcloud()` clears visibility cache state.

After eviction a later visibility pass re-requests and re-uploads the node. The unit suite
covers visibility → `lru.freeMemory()` → reload.

## Tools and insertions

Each insertion tool owns:

- its `cancel_insertions` listener;
- its drag/drop listeners;
- the object it created in the scene.

Cancellation (Escape, tool switch, scene swap, viewer destroy, unmount) removes only that
object if incomplete, tears down listeners, and clears the drag reference if the drag
belongs to the tool. Completed measurements/profiles/volumes/annotations and pre-existing
objects are not removed.

`InputHandler` owns the drag lifetime during mouse and touch dispatch. A tool must not null
`this.drag` from a `drop` listener because `onMouseUp`/`onTouchEnd` still reads
`this.drag.object` after dispatch. Listener teardown and drag clearing are separate paths.

For touch:

- `onTouchStart` preserves a tool-owned drag; only a dragless touch creates navigation drag.
- `onTouchEnd` dispatches `drop` to the dragged object, falling back to input listeners.

## Workers and assets

Workers are registered once in `runtime.ts` with logical names and `new URL(..., import.meta.url)`
so bundlers emit them. A missing worker raises `WorkerUnavailableError` instead of a silent
404. Worker pooling is process-wide; `discardWorker()` removes a broken worker,
`terminateAll()` tears the pool down.

Decoded ArrayBuffers are transferred, not copied. Requests are cancelled or ignored when a
node is no longer wanted; stale responses must not overwrite newer state.

## React

`usePotree` owns one viewer per container, survives StrictMode's double effect, keeps
`destroy` stable, and aborts the pending `loadPointCloud` metadata request when the URL
changes or the hook unmounts (a result that still arrives is disposed). The React panel owns
the `ProfileWindowController` it creates and destroys it on close/unmount.

## Package-level imports

Importing `@hungtx2001/potree/core` must not touch `document`, `window`, or WebGL. Viewer and React
entries may access DOM only when constructed, not at module import time. SSR consumers use
`ssr: false` / client-only boundaries for the viewer entry.

## Verification

- `tests/core/octree-lifecycle.test.ts` — eviction/reload/LRU balance.
- `tests/core/loadpointcloud-errors.test.ts` — loader rejection propagation.
- `tests/react/cleanup-insertions.test.ts` — scene-scoped cleanup.
- `tests/react/usePotree.test.tsx` — StrictMode, cancellation, destroy.
- `tests/browser/ui.spec.ts` — real mouse/touch placement, Escape, tool switch, scene swap.
- `benchmarks/` — heap before/after load, after cycles, after destroy; canvas count.
