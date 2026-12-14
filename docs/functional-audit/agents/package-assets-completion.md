# Package resources and asset delivery

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `e371c1af`.
Scope: `src/core/runtime/*`, resource-path call sites, `tests/browser/assets.*`.
No UI, `package.json`, README, or dist edits were made by this work; `dist/` was
rebuilt as required.

## Changes

- New `src/core/runtime/resources.ts`: `resolveResourceUrl(path)` joins
  `runtime.resourcePath` (default `./resources`) with the asset path and resolves
  the result against `document.baseURI` when a DOM exists. Fixes relative bases
  (`./resources`) throwing `TypeError: Invalid URL` in `new URL(...)` call sites.
  Exported from `@hungtx2001/potree/core`.
- All resource call sites now use it: `NavigationCube`, `Compass`,
  `Annotation`/`Message` close icon, `TransformationTool` focus icon,
  `PointCloudMaterial.generateMatcapTexture`, `VRControls` help image,
  `OrientedImages` loading placeholder, `viewer.setBackground('skybox')` and the
  legacy `loadGUI` menu/map icons.
- `runtime.ts` default resource root is layout-aware: source tree
  (`src/core/runtime/runtime.ts` → `<repo>/resources`) and built package
  (`dist/*.js` → `<package>/resources`). This fixes every `npm run dev` example,
  which previously requested `/src/core/resources/**` (404).

## Asset inventory

Resolution helper = `resolveResourceUrl()`. “Tarball” = `npm pack --dry-run
--ignore-scripts --json` file list (352 files, 167 under `resources/`).

| Asset | Source reference | Shipped path | Resolution | Test |
| --- | --- | --- | --- | --- |
| Navigation cube faces F/B/L/R/D/U | `src/core/navigation/NavigationCube.ts:28` | `resources/textures/navigation/*.png` | `resolveResourceUrl` | requested, 200 (default/subpath/CDN) |
| Compass image | `src/core/tools/Compass.ts:55` | `resources/images/compas.svg` | `resolveResourceUrl` | requested, 200 |
| Annotation close icon | `src/core/tools/Annotation.ts:107` | `resources/icons/close.svg` | `resolveResourceUrl` | requested, 200 |
| Message close icon | `src/core/utils/Message.ts:20` | `resources/icons/close.svg` | `resolveResourceUrl` | requested, 200 |
| Transformation focus icon | `src/core/tools/TransformationTool.ts:242` | `resources/icons/eye_2.png` | `resolveResourceUrl` | requested, 200 |
| Skybox (default 2.0) | `src/viewer/viewer.ts:788` | `resources/textures/skybox2/{px,nx,py,ny,pz,nz}.jpg` | `resolveResourceUrl` | 6 requested, 200 |
| Matcap textures (27 jpg; default `matcap.jpg`, UI-selectable set) | `src/core/materials/PointCloudMaterial.ts:1014` | `resources/textures/matcap/*.jpg` | `resolveResourceUrl` | `basic_1.jpg` requested, 200; all 27 in tarball |
| VR controller help | `src/core/navigation/VRControls.ts:420` | `resources/images/vr_controller_help.jpg` | `resolveResourceUrl` | requested, 200 |
| Oriented-image placeholder | `src/core/tools/OrientedImages.ts:339` | `resources/images/loading.jpg` | `resolveResourceUrl` | requested, 200 |
| Legacy menu toggle icon | `src/viewer/viewer.ts:1969` | `resources/icons/menu_button.svg` | `resolveResourceUrl` | fetched, 200 (loadGUI itself blocked by separate VRButton limitation) |
| Legacy map toggle icon | `src/viewer/viewer.ts:1974` | `resources/icons/map_icon.png` | `resolveResourceUrl` | fetched, 200 |
| Decoder workers (9) | `src/core/runtime/runtime.ts:102-118` | `dist/assets/*Worker*.js` | `new URL(..., import.meta.url)` in build | 9 chunks requested, 200 |
| laz-perf WASM | `src/workers/las/lazPerf.ts:9` (`?url`) | inlined base64 in worker chunk | Vite asset URL, no runtime fetch | present in `EptLaszipDecoderWorker` chunk; no 404 |
| Zstd/Brotli decoders | `src/workers/ept/decompressZstd.ts`, `DecoderWorker_brotli` | inline JS in worker chunks | bundled | worker chunks 200 |
| Stylesheet | `src/index.ts:1-2` imports `styles/theme.css`, `styles/potree.css` | `dist/potree.css` (`./css` export) | package export, scoped PostCSS | fetched, 200 |
| GLSL shaders | `src/core/materials/*.ts` `?raw` imports (`pointcloud`, `edl`, `blur`, `normalize`) | inlined into JS | Vite `?raw` | no runtime fetch |
| Languages (18 JSON) | none in `src`; `viewer.setLanguage` only calls host-global `i18n.setLng` | `resources/lang/**` | ship-only, caller hosts i18n | optional, unused by package |
| Stanford bunny models (3) | none in `src` | not packed (`files` excludes `resources/models/**`) | demo data | optional, excluded |
| Shapefile sample (2) | none in `src`; `ShapefileLoader` takes a caller file | not packed (`files` excludes `resources/shapefiles/**`) | user-provided input | optional, excluded |
| Other legacy icons/textures | no `src` reference (e.g. `icons/*` 84 of 88, `textures/skybox`, `images/background.jpg`, `child_indices.svg`, `vr_controller_help.svg`) | shipped where not excluded | none | unused legacy, not required |
| `resources/icons/matcap/**` | none in `src` | excluded from tarball | none | unused, excluded |

No absolute dev path is emitted; all URLs derive from `import.meta.url`,
`runtime.resourcePath`, or `document.baseURI`.

## Browser asset test

`tests/browser/assets.spec.ts` starts the built-dist package under a plain Vite
root and under a `/app/` base, plus a CORS static origin. It records every
response and fails on any 4xx/5xx under `/resources/` or `/assets/`:

1. Built dist layout (`/dist/potree.js`): vanilla `Viewer` + `PotreeViewer`
   React mount; all required resources, 9 worker chunks and `dist/potree.css`
   observed, zero errors.
2. Source dev example (`/src/index.ts`): assets resolve to `/resources/**`.
3. Deployment under `/app/`: default `runtime.resourcePath` is
   `/app/dist/../resources`; assets requested from `/app/resources/**`.
4. Relative `runtime.setResourcePath('./resources')`: resolves against
   `document.baseURI`, assets from `/resources/**`.
5. Absolute CDN base `runtime.setResourcePath('http://…/resources')`: every
   asset requested from that origin (CORS enabled).

Commands:

```sh
npx playwright test -c tests/browser/playwright.config.ts assets.spec.ts
# 5 passed
```

## 404 list before/after

Before (measured while adding the source-dev case): the dev Vite server returned
404 for every asset under `/src/core/resources/…`, because the module-relative
default assumed the published `dist/` layout:

```
404 /src/core/resources/textures/navigation/{F,B,L,R,D,U}.png
404 /src/core/resources/images/compas.svg
404 /src/core/resources/icons/{close,eye_2,menu_button}.svg
404 /src/core/resources/icons/map_icon.png
404 /src/core/resources/textures/skybox2/{px,nx,py,ny,pz,nz}.jpg
404 /src/core/resources/textures/matcap/basic_1.jpg
404 /src/core/resources/images/{loading,vr_controller_help}.jpg
```

The relative-base case could not complete at all: `new URL('./resources/…')`
throws before a request is made.

After: zero 404/4xx for all required resources, worker chunks and CSS in all
five cases. Absolute-dist root, subpath, CDN and relative-base cases all pass.

## Verification

```sh
npx tsc --noEmit                  # passed, 0 errors
npm run build                     # success; declarations generated
npx playwright test -c tests/browser/playwright.config.ts assets.spec.ts
# 5 passed (30.1s)
```

Skipped: Webpack 5 / Next.js execution in this spec; their build-time resolution
is exercised by the separate `tests/consumer` suite and the dist only uses
`import.meta.url` plus `resolveResourceUrl`'s `document.baseURI` fallback.

Remaining optional assets, explicitly documented: `resources/lang/**` (no loader
in package), `resources/models/**` and `resources/shapefiles/**` (excluded from
the tarball, demo/input data), and unreferenced legacy icons/textures. None is
requested by a supported feature.
