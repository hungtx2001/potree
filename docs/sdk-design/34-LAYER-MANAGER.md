# 34 — Unified Layer Manager

Status: design. No layer manager code exists. Anything labelled PROPOSED is a candidate
contract.

Scope: one abstraction for every dataset the viewer attaches, a selector-based subscription
API for UI, and the only handoff from the conversion pipeline (`28-DATASET-MANIFEST.md`).
Out of scope: rendering, cameras, tools, projection math.

## 1. Current state (measured)

There is no layer object today. `Scene` keeps one typed array per content type:

| Array | Evidence |
|---|---|
| `pointclouds` | `src/core/Scene.ts:30` |
| `annotations` (a single `Annotation` container) | `src/core/Scene.ts:16`, `src/core/Scene.ts:488` |
| `measurements`, `profiles`, `volumes`, `polygonClipVolumes` | `src/core/Scene.ts:31-34` |
| `orientedImages`, `images360`, `geopackages` | `src/core/Scene.ts:36-38` |

Adding and removing a point cloud dispatches `pointcloud_added` / `pointcloud_removed`
(`src/core/Scene.ts:168-204`); `removePointCloud` disposes by default
(`src/core/Scene.ts:186`). The viewer re-dispatches those events
(`src/viewer/viewer.ts:456`, `src/viewer/viewer.ts:468`) and exposes `scene_changed`
(`src/viewer/viewer.ts:81`).

Consequences visible in the code:

- **Identity is the object reference.** `name` is free text, defaulting to `'pointcloud'`
  (`src/core/index.ts:177`), and the React panel falls back to `Point Cloud N`
  (`src/react/panels/LayersPanel.tsx:106`). There is no stable id, no `kind`, no `crs`, no
  `bounds` on the client object.
- **Visibility is per cloud, opacity is global.** `visible` is a defined property that
  invalidates the visibility cache (`src/core/octree/PointCloudOctree.ts:212-226`);
  `Viewer.setOpacity` writes every cloud's material (`src/viewer/viewer.ts:947-953`). Per-layer
  opacity has no API even though the material is per cloud.
- **No CRS contract.** `PointCloudOctree.projection` is `any`
  (`src/core/octree/PointCloudOctree.ts:128`), copied from the loader
  (`src/core/loader/POCLoader.ts:140`); EPT parses `srs` with `proj4`
  (`src/core/octree/PointCloudEptGeometry.ts:52`). Nothing validates that two attached clouds
  share a CRS or vertical datum.
- **No subscription surface in core.** React re-renders by listening to raw scene events and
  bumping a counter (`src/react/panels/LayersPanel.tsx:50-77`), then rebuilds the whole tree
  from `scene.pointclouds` (`src/react/panels/LayersPanel.tsx:92-157`).
- **Scene switching detaches without disposing.** `setScene` drops visibility-cache entries
  for the retired scene (`src/viewer/viewer.ts:604-619`) and leaves ownership with the caller.
- **Only point clouds and ad-hoc scene collections exist.** No terrain, 3D Tiles, raster or
  vector layer implementation exists in `src/` (search finds no `tileset` / terrain code); a
  unified model must therefore reserve those kinds rather than wrap them.

## 2. Layer model (PROPOSED)

```ts
export type LayerKind =
  | 'pointcloud' | 'terrain' | 'imagery' | 'vector' | 'tileset';

export type LayerState =
  | 'idle'        // registered, nothing requested
  | 'resolving'   // manifest fetch / validation
  | 'loading'     // data in flight
  | 'ready'       // renderable or attached
  | 'error';      // terminal until retried/removed

export interface LayerCapabilities {
  readonly geometry: boolean;     // contributes drawable geometry
  readonly picking: boolean;      // selectable / queryable
  readonly attributes: boolean;   // per-point or per-feature attributes
  readonly styleable: boolean;    // opacity/color/filter without re-fetch
  readonly timeSeries: boolean;   // PROPOSED; no current format
}

export interface LayerSource {
  readonly manifestId: string;    // 28-... `id` (ULID) when the manifest exists
  readonly manifestUrl?: string;
  readonly uri: string;           // primary asset, already resolved
  readonly format: string;        // `potree2` | `copc` | `ept` | ... (manifest `format`)
  readonly datasetDigest?: string; // SHA-256 over assets (28-... §3)
}

export interface Layer {
  readonly layerId: string;       // stable for the manager's lifetime; never array index
  readonly kind: LayerKind;
  readonly name: string;
  readonly crs: LayerCrs;
  readonly bounds: LayerBounds | null;
  readonly source: LayerSource;
  readonly capabilities: LayerCapabilities;
  readonly state: LayerState;
  readonly error: LayerError | null;

  visible: boolean;               // per layer, not per scene
  opacity: number;                // 0..1, per layer
  zIndex: number;                 // ordering hint; ties broken by insertion order
  metadata: Readonly<Record<string, unknown>>; // manifest views, not mutable app state
}

export interface LayerCrs {
  readonly mode: 'local' | 'georeferenced'; // manifest `crs.output === 'local'` → local, see 31 §1
  readonly output: string | null;       // EPSG code / PROJ string from manifest `crs.output`; null iff mode === 'local'
  readonly verticalDatum: string | null;
  readonly verticalUnit: string | null;
  readonly transform: string | null;    // manifest `crs.transform`; audit only
}

export interface LayerBounds {
  readonly crs: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}
```

Rules:

- `layerId` is minted once: manifest `id` when present, otherwise a generated ULID. A name is
  never an identifier; two layers may share a name.
- `kind` is immutable. Replacing a point cloud with terrain is remove + add, not a mutation.
- `bounds` are in `crs.output`, or in the declared linear unit when `crs.mode === 'local'`,
  exactly as in the manifest; no reprojection happens in the manager.
- `state` and `error` change only through the manager; consumers read them, never write them.
- Mutable presentation (`visible`, `opacity`, `zIndex`) is the only writable surface, and it
  goes through methods so change events are emitted once.
- Annotations are **not** layers. They are user content bound to a scene, are serialized by
  project save/load (`src/viewer/SaveProject.ts:198`, `src/viewer/LoadProject.ts:307`), and
  already live in a separate container (`src/core/Scene.ts:16`). Treating them
  as data layers would conflate project state with dataset state and break removal semantics.
  The same applies to measurements, volumes, profiles and clip volumes.

### Lifecycle hooks (adapter contract, PROPOSED)

The manager owns state; adapters own format work. One interface, called only on explicit
operations:

```ts
export interface LayerAdapter {
  readonly kind: LayerKind;
  readonly capabilities: LayerCapabilities;
  /** Resolve the source and return a handle. Must honour `signal`. */
  load(layer: Layer, signal: AbortSignal): Promise<LayerHandle>;
  /** Attach geometry to the scene; no I/O, no manifest parsing. */
  attach(handle: LayerHandle, scene: unknown): void;
  /** Detach without disposing; safe to re-attach the same handle. */
  detach(handle: LayerHandle, scene: unknown): void;
  setVisible(handle: LayerHandle, visible: boolean): void;
  setOpacity(handle: LayerHandle, opacity: number): void;
  /** Release GPU objects and any partial state; idempotent. */
  dispose(handle: LayerHandle): void;
}
```

| Hook | Called on | Must not |
|---|---|---|
| `load` | `add`, `retry`, reload after `unload` | touch the scene or dispatch manager events |
| `attach` | transition to `ready`, `setScene` re-attach | fetch, parse the manifest, mutate other layers |
| `detach` | `remove`, `unload`, `setScene` away | dispose resources while another holder exists |
| `setVisible` / `setOpacity` | the matching operation | trigger a reload or a frame-loop subscription |
| `dispose` | refcount 0, `destroy`, failed load | throw; it must be idempotent |

Hooks are synchronous except `load`. Any hook that needs to report progress does so through
manager state, never by calling UI code.

### Kinds and capability defaults (PROPOSED)

| Kind | Contributes geometry | Picking | Attributes | Styleable | Available today |
|---|---|---|---|---|---|
| `pointcloud` | yes | yes | yes | yes (opacity, filters) | yes — Potree 1.x/2.0, EPT, COPC, LAS/LAZ decode |
| `terrain` | yes | yes (height) | no | no | no implementation; reserved |
| `imagery` | no (overlay) | no | no | yes (opacity) | only 360/oriented images as scene objects (`src/core/Scene.ts:37-38`) |
| `vector` | yes | yes | yes | yes | only GeoPackage/Shapefile ingestion into `geopackages` (`src/core/Scene.ts:38`) |
| `tileset` | yes | yes (feature) | yes | limited | no implementation; reserved |

Unsupported kinds register with `state: 'ready'` only if an adapter exists. Otherwise the
manager rejects the add with `format_unsupported`; it does not create a layer that can never
render.

## 3. Manifest handoff (`28-DATASET-MANIFEST.md`)

The manifest is the only contract. The manager never reads converter-specific metadata.

| Manifest field | Layer field | Behaviour |
|---|---|---|
| `id` | `layerId`, `source.manifestId` | required; duplicate id in one manager → `duplicate_layer` error |
| `format` | `source.format`, `kind` | format→kind map; unknown format → `format_unsupported` |
| `bounds` | `bounds` | required; copied verbatim, no recomputation |
| `crs.output`, `crs.verticalDatum`, `crs.verticalUnit`, `crs.transform` | `crs` | `crs.output === 'local'` → valid local layer (31 §1); non-empty `crs.output` that cannot be resolved → `crs_unsupported`; `crs` absent → `crs_missing` for kinds that place geometry (declaration is mandatory, value may be `local`) |
| `pointCount` / `featureCount` | `metadata` | informational, drives UI only |
| `resolution` | `metadata` | informational |
| `lod` | `metadata` | adapter chooses scheme; manager does not interpret it |
| `assets[]` | not stored | adapter resolves asset paths against `storage.base` |
| `storage.base`, `storage.publicBaseUrl` | `source.uri` | resolution happens once at add |
| `validation` | gate | `validation.ok === false` → rejected, never registered |
| `source.attribution`, `source.license` | `metadata` | must reach the UI attribution surface |
| `provenance.jobId` | `metadata` | audit only |
| `extensions` | ignored | unknown vendor data must not affect behaviour |

Validation and versioning, aligned with `28-DATASET-MANIFEST.md` §1 and §6:

| Case | Result |
|---|---|
| `schemaVersion` major `1` | accept; unknown minor fields ignored |
| unknown major (e.g. `2.0`) | reject with `manifest_version_unsupported`; do not guess |
| missing `schemaVersion` | reject `manifest_invalid` |
| required field missing or wrong type | reject `manifest_invalid`, list path |
| duplicate `id` | reject `duplicate_layer`; existing layer untouched |
| `validation.ok === false` | reject `dataset_invalid` |
| asset hash mismatch at registration | `state: 'error'`, code `asset_hash_mismatch` (policy: registration verifies, per §3 of 28) |
| manifest v1 with optional unknown field | accept and preserve in `metadata` only if namespaced by `extensions` |

Rejecting must be observable: the add call returns the error, the registry is unchanged, and
no partial layer object leaks to subscribers. There is no silent downgrade and no best-effort
loading of an unknown major version.

## 4. Operations and semantics (PROPOSED)

| Operation | Semantics |
|---|---|
| `add(descriptor or manifest)` | validate, mint `layerId`, register in `resolving`, begin load; emits `added` once, then `state` |
| `remove(layerId)` | abort in-flight work, detach, drop registration, dispose when no other holder; emits `removed` once |
| `replace(layerId, next)` | load the replacement first, then swap and remove the old in one commit; consumers never observe an empty slot |
| `reorder(layerId, zIndex)` | reorder only; no reload, no visibility-cache work beyond ordering |
| `setVisible(layerId, bool)` | toggles the underlying cloud's `visible` (`src/core/octree/PointCloudOctree.ts:212`) and emits one `changed` |
| `setOpacity(layerId, 0..1)` | writes that layer's material opacity; the current global `Viewer.setOpacity` (`src/viewer/viewer.ts:947-953`) remains a bulk convenience |
| `setScene(scene)` | detaches listeners from the old scene, attaches to the new; does **not** dispose layers owned elsewhere |
| `select(layerId, objectHandle \| null)` | binds selection to a layer; removing that layer clears the selection and emits `selection` |
| `unload(layerId)` | frees GPU resources and streamed nodes but keeps the descriptor; layer returns to `idle` and can reload |
| `destroy()` | terminal: abort all, dispose all, unsubscribe all; later calls throw |

Multiple datasets are the normal case: N layers, one scene, one ordering. Scene switching
(`src/viewer/viewer.ts:604`) moves the registry reference with the scene; a layer registered
against scene A is not implicitly visible in scene B unless re-attached.

### CRS rule: no silent reprojection

- Every geometry-contributing layer must **declare** its mode. `crs.output: 'local'` is a
  first-class valid mode (`31-GEOSPATIAL-CORE.md` §1): the layer renders, measures and
  profiles in declared linear units, and georeferenced operations refuse it with a typed
  reason. A missing `crs` object is still an error (`crs_missing`) — local must be explicit,
  never inferred from bounds or from the first asset.
- A declared `crs.output` that cannot be resolved to a transform is a **defect**, not a local
  layer: `crs_unsupported` with the offending string preserved verbatim. Never fall back to
  local, never leave `mode` unset.
- The manager may hold layers with different **horizontal** CRS only if each layer carries a
  declared transform and the adapter applies it once at load; the manager never projects per
  vertex, per node or per frame.
- **Vertical datum mismatch is always an error** (`crs_vertical_mismatch`), even when the
  horizontal CRS matches. Mixing DHHN2016 with ellipsoidal heights is a correctness defect,
  not a visual one.
- The existing per-point-cloud `projection` pass-through
  (`src/core/octree/PointCloudOctree.ts:128`, `src/core/loader/POCLoader.ts:140`) and the
  `proj4` use in `src/core/octree/PointCloudEptGeometry.ts:52` stay adapter-internal. The layer
  contract exposes the declared CRS, never a mutable projection object.

## 5. Subscription API (PROPOSED)

Core stays DOM-free and React-free (`src/core/index.ts:1-3`). The manager exposes a plain
store; React bindings live in `/react`.

```ts
export interface LayerManager {
  getSnapshot(): Readonly<LayerSnapshot>;       // { layers, order, sceneRevision, selection }
  subscribe(listener: () => void): () => void;  // whole-registry, for panels
  subscribeSelector<T>(select: (s: LayerSnapshot) => T,
                       listener: (value: T) => void,
                       equals?: (a: T, b: T) => boolean): () => void;
  subscribeLayer(layerId: string, listener: (layer: Layer) => void): () => void;
  add(source: LayerSource | ManifestV1): Promise<Layer>;
  remove(layerId: string): Promise<void>;
  replace(layerId: string, source: LayerSource | ManifestV1): Promise<Layer>;
  setVisible(layerId: string, visible: boolean): void;
  setOpacity(layerId: string, opacity: number): void;
  select(layerId: string | null, object: unknown): void;
}
```

Event granularity, exhaustive:

| Event | Payload | When |
|---|---|---|
| `layer:added` | layer snapshot | registration succeeded |
| `layer:removed` | `{ layerId }` | registration dropped |
| `layer:changed` | `{ layerId, keys }` | visible/opacity/zIndex/name/metadata changed |
| `layer:state` | `{ layerId, state, error? }` | state machine transition only |
| `order:changed` | ordered `layerId[]` | reorder or add/remove affecting order |
| `scene:changed` | `{ sceneRevision }` | `setScene` |
| `selection:changed` | `{ layerId, object }` | selection binding changed |

Rules:

- No notifications during frames, camera updates, LOD traversal or worker progress. Progress,
  if exposed at all, is throttled to a fixed interval (PROPOSED: ≥250 ms) and never per node.
- One emission per user-visible operation. `replace` emits `added` + `order:changed` +
  `removed` in one flush, not three intermediate renders.
- Selectors compare by reference or supplied `equals`; `getSnapshot()` is stable between
  changes so `useSyncExternalStore` semantics hold.
- Original `Scene` events remain for compatibility, but the manager is the supported path;
  React code currently listening to `pointcloud_added` etc.
  (`src/react/panels/LayersPanel.tsx:50-77`) migrates to selectors.

## 6. Resource ownership

| Resource | Owner | Release |
|---|---|---|
| Geometry/buffers/textures of a point cloud | the cloud tree (`PointCloudOctree.dispose`, `src/core/octree/PointCloudOctree.ts:1052`) | on `remove` when refcount hits 0, or on `unload` |
| Visibility cache / LRU entry | global engine caches (`forgetPointcloud`, `src/core/rendering/Potree_update_visibility.ts:14`) | on detach (`src/core/octree/PointCloudOctree.ts:1130`, `src/viewer/viewer.ts:619`) |
| HQ renderer slot | `HQSplatRenderer` | viewer removes its per-cloud state on `pointcloud_removed` (`src/viewer/viewer.ts:467`) |
| In-flight loads | the load promise, aborted via `AbortSignal` (`src/core/types.ts:121-124`, `src/core/index.ts:169-175`) | aborted on `remove`, `replace` and `destroy` |
| Manifest / descriptor | layer registry | dropped on `remove`, kept on `unload` |

Semantics:

- `unload` ≠ `remove` ≠ `destroy`. Unload keeps identity and metadata; remove forgets the
  layer; destroy ends the manager.
- Refcounting is by dataset digest, not by layer: two views (or two scenes) showing the same
  immutable dataset share one resource. Refcount increments on attach, decrements on detach;
  zero triggers dispose.
- Aborting an in-flight load must reject the caller with `AbortError`, dispose any partially
  built tree (`src/core/index.ts:169-175` shows the existing abort-dispose pattern) and emit
  no `added`/`removed`.
- Removing a layer that other holders reference detaches it but does not dispose; the last
  holder disposes. This is the only reason a removed layer may still hold GPU memory.

## 7. State machine

```
idle --add/load--> resolving --ok--> loading --ok--> ready
                      |                 |              |
                      | error           | error        +--unload--> idle
                      v                 v
                    error <-------- error
 ready --remove--> disposed (terminal)
 error --retry--> resolving
```

| From | Event | To | Side effects |
|---|---|---|---|
| idle | `load` | resolving | manifest fetch/validate |
| resolving | valid manifest | loading | adapter starts; registrations abortable |
| resolving | invalid/unsupported version | error | layer not renderable; error code set |
| loading | adapter attached | ready | `layer:state` once |
| loading | failure | error | partial resources disposed |
| loading | abort | disposed (not registered) | caller gets `AbortError` |
| ready | `unload` | idle | buffers freed, descriptor kept |
| idle | `load` | resolving | reload allowed |
| error | `retry` | resolving | prior error cleared |
| any | `remove` | disposed | abort, detach, dispose when refcount 0 |

Error codes: `manifest_invalid`, `manifest_version_unsupported`, `dataset_invalid`,
`duplicate_layer`, `format_unsupported`, `crs_missing`, `crs_unsupported`,
`crs_vertical_mismatch`, `asset_missing`, `asset_hash_mismatch`, `network`, `aborted`.

`unsupported` is not a stable layer state; unsupported input becomes an error with
`format_unsupported` or `manifest_version_unsupported`. A separate sticky `unsupported` state
tempts callers to render nothing forever; an error has a retry path and a reason string.

### Test matrix (PROPOSED)

| Case | Expected |
|---|---|
| manifest v1 complete | layer `ready`, bounds/CRS equal to manifest |
| unknown major version | `manifest_version_unsupported`, registry unchanged |
| `crs.output: 'local'` + linear unit | layer `ready`, `crs.mode === 'local'`, geo operations refuse |
| `crs.output: 'EPSG:999999'` (unresolvable) | `crs_unsupported`, registry unchanged |
| `crs` object absent | `crs_missing` |
| two layers, matching CRS | both render, order stable |
| two layers, different vertical datum | second rejected `crs_vertical_mismatch` |
| duplicate manifest `id` | `duplicate_layer`, first layer untouched |
| `remove` during `loading` | `AbortError`, no `added`, no leaked tree |
| `replace` | no empty-frame event sequence; old disposed |
| per-layer opacity | only target material changes |
| two scenes share one dataset | one dispose after both detach |
| `unload` then `add` again | reload succeeds with same `layerId` |
| 60-frame camera run | zero subscription callbacks |
| subscribe/unsubscribe during notification | no listener leak, no crash |
| unsupported kind | error, no registered layer |

## 8. What must not go into the manager

| Concern | Why not |
|---|---|
| Rendering / draw order / EDL / HQ splat | renderers already own it (`src/core/rendering/`); duplicating state creates two sources of truth |
| Camera, controls, view | `View`/controls are scene-level; layer opacity must not touch camera |
| Tool logic (measure, clip, volume) | tools operate on the active scene and its objects; a layer switch is not a tool switch |
| LOD scheduling, worker pool, budget | engine hot path; layer manager must add zero per-frame work |
| Entitlement checks | only at public API boundaries (`ARCHITECTURE.md` invariant 1); never inside `updateVisibility` |
| Persistence format | project save/load is a viewer concern; the manager exposes descriptors, not files |
| React state | core stays framework-free; bindings live in `/react` |
