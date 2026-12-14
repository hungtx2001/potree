# Floating Toolbar Audit — Icons, States and Tool Wiring

Audit date: 2026-12-14. Scope: `src/viewer/ui/*`, `src/react/*`, toolbar CSS,
browser/unit tests. Baseline for "before": git `HEAD` 3566745d captured from a
separate worktree and built with the same Vite/Chromium conditions.

## 1. Result summary

- Sub-toolbars are now icon-only. Before: 12/13 navigation items and every item
  in Display, Measurements, Clipping and Camera were text; widths ranged
  36–81 px. After: 0 visible labels, 100% SVG, all targets 36×36 px.
- Main and sub toolbars share one 24×24 path set, `stroke-width: 1.75`,
  `currentColor`, round caps/joins (20×20 optical box).
- Active state is derived from viewer state for navigation controls, display
  attributes and clip task/method, not only from the last click.
- Theme and fullscreen now target the outer `.potree-viewer` container (the
  toolbar previously stayed dark and was excluded from fullscreen).
- Functional browser tests cover measurement options, a real screen-clip drag
  with pixel-density checks inside/outside, navigation, projection, display
  attributes, removal/recovery, volume, profile and POV.
- Typecheck, build, 271 unit tests and 3 browser tests pass. The browser harness
  (`tests/browser`, Playwright) was removed by upstream cleanup `7411a5fb`; its
  run and screenshots are retained here from `cd28b896`, before the rebase.

Artifacts: [`screenshots/`](screenshots), [`icon-set-current.png`](icon-set-current.png),
[`capture-metrics.json`](capture-metrics.json).

## 2. Reference research

No local `refs/` directory exists. Upstream sources were fetched from the
official repositories.

| Project | Ref | Files inspected | What was inherited |
| --- | --- | --- | --- |
| Potree | [`potree/potree` develop](https://github.com/potree/potree/tree/develop), commit [`b58a590`](https://github.com/potree/potree/commit/b58a590ed6f1d2d19378f381149539b57f88416f) (2026-11-20) | [`src/viewer/sidebar.js`](https://github.com/potree/potree/blob/develop/src/viewer/sidebar.js), [`src/viewer/potree.css`](https://github.com/potree/potree/blob/develop/src/viewer/potree.css), `resources/icons/*` (70 SVG + 16 PNG), [`examples/toolbar.html`](https://github.com/potree/potree/blob/develop/examples/toolbar.html) | Tool semantics and insertion options; icon inventory; `title` tooltips; hover feedback (`filter: drop-shadow`) |
| WebODM | [`OpenDroneMap/WebODM` master](https://github.com/OpenDroneMap/WebODM/tree/master), commit [`5b3268a`](https://github.com/OpenDroneMap/WebODM/commit/5b3268a836c9f8376f3b727eb0e41bbed2bcf8cd) (2026-12-08) | [`Toolbar.jsx`](https://github.com/OpenDroneMap/WebODM/blob/master/app/static/app/js/components/modelview/Toolbar.jsx), [`Toolbar.scss`](https://github.com/OpenDroneMap/WebODM/blob/master/app/static/app/js/css/modelview/Toolbar.scss), [`Icons.scss`](https://github.com/OpenDroneMap/WebODM/blob/master/app/static/app/js/css/modelview/Icons.scss) | Grouped main + secondary toolbar architecture; 24×24 stroke icon language; 44 px bar, 36×36 buttons, 4 px gap, 3/4 px padding, 4 px radius; active/hover/disabled tokens; separators; overflow behaviour |

Potree's original icons are mixed 32×32 Inkscape assets, including raster
`angle.png` and `earth_controls_1.png`; they are not usable as one 20 px
`currentColor` set. WebODM's `mv-icon` masks are 24×24 stroke-2 glyphs at 20×20,
which is the closest professional reference for a compact icon toolbar.

Intentional differences from WebODM:

- `stroke-width: 1.75` instead of `2`. At the actual 20 px render, 2 px made the
  13-icon navigation row optically heavier than the 1.75 px rest of the UI.
- Active colour follows Potree's accent theme (`--potree-accent`) rather than
  WebODM's fixed `#6f8a95`.
- Destructive controls use a red hover state, which WebODM does not distinguish.
- Tooltips use native `title`/`aria-label`, matching both references.

## 3. Tool-by-tool audit

Legend: `✔` correct and distinct; `△` acceptable with tooltip; `→` changed in
this audit.

### Main toolbar

| Tool | Potree reference | WebODM reference | Current icon | Semantic | Visual | Required changes |
| --- | --- | --- | --- | --- | --- | --- |
| Navigation | navigation section, no group icon | `mv-icon-navigation` (paper plane) | compass with needle + cardinal ticks `→` | ✔ | ✔ | None |
| Display | eye_2/palette controls | `mv-icon-display` eye | eye | ✔ | ✔ | None |
| Measurements | ruler/`#tools` | `mv-icon-ruler` | horizontal ruler with ticks `→` | ✔ | ✔ | None |
| Clipping | clip_volume.svg | `mv-icon-clip` | scissors | ✔ | ✔ | None |
| Annotation | annotation.svg | `mv-icon-annotation` speech bubble | speech bubble `→` | ✔ | ✔ | None |
| Camera | camera_animation.svg | `mv-icon-video` | camera | ✔ | ✔ | None |
| Layers | cloud/scene tree | `mv-icon-layers` | stacked layers | ✔ | ✔ | None |
| Classification filter | filters sidebar | filter | funnel | ✔ | ✔ | None |
| Settings | settings | `mv-icon-settings` gear | gear | ✔ | ✔ | None |
| Theme | — | — | sun/moon | ✔ | ✔ | Was stroke 2 `→` |
| Fullscreen | — | — | corners/minimize | ✔ | ✔ | Was stroke 2 and always maximize `→` |

### Navigation

| Tool | Potree reference | WebODM reference | Current icon | Semantic | Visual | Required changes |
| --- | --- | --- | --- | --- | --- | --- |
| Orbit | orbit_controls.svg | `mv-icon-orbit` arc+planet | atom/orbit `→` | ✔ | ✔ | Previous ellipse read as an eye |
| Earth | earth_controls*.png/svg | `mv-icon-earth` globe | globe | ✔ | ✔ | None |
| Flight | fps_controls.svg | `mv-icon-fly` plane | paper plane | ✔ | ✔ | None |
| Helicopter | helicopter_controls.svg | `mv-icon-walk` person | side-view helicopter | △ | △ | Tooltip disambiguates Potree's helicopter mode |
| Fit | focus.svg | `mv-icon-viewpoint` | corner brackets | ✔ | ✔ | None |
| Left/Right/Front/Back | left/right/front/back.svg | — | wall + sight arrow `→` | ✔ | ✔ | Re-authored for the shared stroke language |
| Top/Bottom | top/bottom.svg | — | plane + down/up arrow `→` | ✔ | ✔ | Arrow separated from plane after screenshot review |
| Perspective | perspective-camera.svg | — | converging rays `→` | ✔ | ✔ | Replaced bell-like trapezoid |
| Orthographic | orthographic-camera.svg | — | parallel rays + frame `→` | ✔ | ✔ | Replaced generic grid rectangle |

### Display

| Tool | Potree reference | WebODM reference | Current icon | Semantic | Visual | Required changes |
| --- | --- | --- | --- | --- | --- | --- |
| RGB | rgb.svg / gradients | `mv-icon-rgba` palette | three colour circles | ✔ | ✔ | None |
| Elevation | gradients | `mv-icon-elevation` chart | mountain profile | ✔ | ✔ | None |
| Classification | classification filter | `mv-icon-classification` legend | category swatches | ✔ | ✔ | Disabled when unsupported |
| Intensity | gradients | — | strength bars | ✔ | ✔ | Disabled when unsupported |
| Return number | return_number.png | — | concentric echo arcs | △ | ✔ | Disabled when unsupported |
| Normals | normal attribute | — | surface + normal arrow | ✔ | ✔ | Disabled when unsupported |
| EDL | eye_2.png | `mv-icon-xray` | half-filled circle | ✔ | ✔ | None |
| Point cloud settings | settings | — | sliders | ✔ | ✔ | None |

### Measurements

| Tool | Potree reference | WebODM reference | Current icon | Semantic | Visual | Required changes |
| --- | --- | --- | --- | --- | --- | --- |
| Point | point.svg | `mv-icon-point` dot | crosshair + dot | ✔ | ✔ | None |
| Distance | distance.svg | line + two dots | dimension line with arrows/ticks | ✔ | ✔ | None |
| Area | area.svg | polygon + vertices | filled polygon + hatch | ✔ | ✔ | None |
| Circle | circle.svg | plain circle | circle + radius + centre | ✔ | ✔ | None |
| Height | height.svg | tick rectangle | vertical dimension arrows | ✔ | ✔ | Better than both references |
| Angle | angle.png (raster) | angle + arc | two rays + arc | ✔ | ✔ | None |
| Azimuth | azimuth.svg | circle + compass needle | compass needle `→` | ✔ | ✔ | Replaced upload-like arrow |
| Volume | volume.svg | cube | cube with shaded face `→` | ✔ | ✔ | Removed ambiguous plus/add mark |
| Profile | profile.svg | axes + terrain | axes + terrain `→` | ✔ | ✔ | Added axes |
| Clear | reset_tools.svg | `mv-icon-trash` | trash + red hover | ✔ | ✔ | None |

### Clipping / annotation / camera

| Tool | Potree reference | WebODM reference | Current icon | Semantic | Visual | Required changes |
| --- | --- | --- | --- | --- | --- | --- |
| Clip volume | clip_volume.svg | `mv-icon-clipbox` dashed box | cube + dashed cut | ✔ | ✔ | None |
| Clip polygon | clip-polygon.svg | dashed polygon | dashed polygon + vertices `→` | ✔ | ✔ | Dashed to match clip-region language |
| Clip screen | clip-screen.svg | — | monitor + cut | ✔ | ✔ | None |
| Clip task: none | ClipTask.NONE | — | square + slash | ✔ | ✔ | None |
| Clip task: highlight | — | `mv-icon-highlight` hatch | hatched square `→` | ✔ | ✔ | Replaced half fill |
| Clip task: inside | — | `mv-icon-clipin` | square + filled inner | ✔ | ✔ | None |
| Clip task: outside | — | `mv-icon-clipout` | square + dashed inner | ✔ | ✔ | None |
| Method: any | ClipMethod.INSIDE_ANY | — | union of two panels | ✔ | ✔ | Stronger fill |
| Method: all | ClipMethod.INSIDE_ALL | — | intersection of panels | ✔ | ✔ | Stronger fill |
| Remove clips | reset_tools.svg | trash | trash + red hover | ✔ | ✔ | None |
| POV | camera_animation.svg | `mv-icon-pov` frame | viewfinder | ✔ | ✔ | None |
| Annotation | annotation.svg | speech bubble | speech bubble | ✔ | ✔ | None |

## 4. Issues found and fixed

1. **Utility icons hard-coded `strokeWidth="2"`** in React `utilityActions`.
   Replaced with `IconSun`/`IconMoon` and `IconMaximize`/`IconMinimize`
   (fullscreen now reflects `isFullscreen`).
2. **Theme toggle themed the inner canvas container**, so the toolbar stayed
   dark. Now targets `.potree-viewer`; verified computed token `#f1f5f9`.
3. **Fullscreen requested the inner canvas container**, excluding the toolbar.
   Now requests `.potree-viewer`; manual test entered/exited successfully.
4. **Navigation and display items had no state-derived active marking.**
   Orbit/earth/flight/helicopter now compare `viewer.controls`; display items
   compare `material.activeAttributeName`. Added `controls_changed` and
   `attribute_changed` events (including property-panel edits).
5. **Unsupported display attributes were still clickable.** Classification,
   intensity, return-number and normals are now disabled when the loaded cloud
   lacks the source attributes (lion dataset shows three disabled controls).
6. **Ambiguous glyphs found during 4× visual review**: compass slash, shield-like
   tag, upload-like azimuth, fill rectangle for height/profile, volume plus,
   solid clip polygon, half-filled highlight, eye-like orbit, bell-like
   perspective, overlapping top/bottom arrows. All re-authored; unchanged icons
   were left untouched.
7. **Theme initialization assumed dark** even if the host set light before mount.
   Initial state now reads the container's `data-theme`.
8. Existing `ui.spec.ts` asserted orbit was inactive while the default control is
   orbit; assertion updated to the real state.
9. Pre-existing, not fixed: `Viewer.loadGUI` calls `.then` on
   `VRButton.createButton(...)`, aborting the rest of legacy GUI initialization.
   The floating toolbar is created before that line and works; reported here for
   the Vanilla verification limit.
10. **Screen clip used the polygon tool.** `clip-screen` called
    `ClippingTool.startInsertion({type:'screen'})`, which always created a
    `PolygonClipVolume`. It now calls `ScreenBoxSelectTool.startInsertion()`.
    That tool was also fixed for perspective cameras (no `left/right/top/bottom`
    frustum): it sizes a camera-aligned box from the cloud depth range, disables
    orbit controls during the drag, and cancels cleanly on Escape.
11. **Clip visibility culling used unit boxes.** `PointCloudOctree` visibility
    built clip frustums from a unit box at the origin, hiding every node under
    `SHOW_INSIDE`. It now transforms each node AABB by `clipBox.inverse` and
    intersects the shader's `[-0.5,0.5]` cube.
12. **Attribute guards only knew legacy uppercase names.** Modern metadata keeps
    `classification`, `intensity`, `return number`, `rgba`, `NormalX/Y/Z`; guards
    now accept both cases and require all three normal components. Viewer now
    re-dispatches `pointcloud_added/removed` so the guard refreshes when clouds
    change.

## 5. React ↔ Vanilla consistency

| Aspect | React (`src/react/FloatingToolbar.tsx`) | Vanilla (`src/viewer/ui/FloatingToolbar.ts`) | Status |
| --- | --- | --- | --- |
| Tool list | 9 groups + 5 sub-toolbars + 2 utility | 9 flat actions (legacy architecture) | Intentional difference |
| Icon source | shared `iconPaths.ts` via React components | same `iconPaths.ts` via `iconSvg` strings | Identical |
| Icon size / stroke | 20 px / 1.75 | 20 px / 1.75 | Identical |
| Button size | 36×36 | 36×36 | Identical |
| Tooltips | `title` + `aria-label` | `title` + `aria-label` | Identical |
| Hover | surface hover | surface hover | Identical |
| Active | state-derived; local marker for insertions | state-derived for camera toggle | Equivalent |
| Destructive | red hover (`danger`) | no destructive action exists | N/A |
| Sub-toolbar | second bar, icon-only, separators | not present (flat by design) | Intentional |
| Theme | toggles `.potree-viewer` | toggles outermost `.potree_container` | Equivalent |
| Responsive | horizontal scroll, no viewport overflow | horizontal scroll | Equivalent |
| Accessibility | role toolbar, pressed/expanded, disabled | role toolbar, pressed, disabled | Equivalent |

Vanilla equivalent actions (`menu`, fit, top/front view, perspective,
distance, clip box, theme, fullscreen) use the same paths and visual rules.
Vanilla is not required to grow the new grouped/sub-toolbar UI; its flat
architecture is the legacy `loadGUI` contract.

## 6. Visual verification

Screenshots were taken at 2× DPR (4× for state details) against the same local
`lion_takanawa` point cloud. Before images come from git `HEAD` built in a
separate worktree on a separate port.

| Evidence | Path |
| --- | --- |
| Before/after main dark | `screenshots/before-main-dark.png`, `screenshots/after-main-dark.png` |
| Before/after each sub-bar | `screenshots/{before,after}-sub-{navigation,display,measurements,clipping,camera}-dark.png` |
| Hover | `after-hover-area.png`, `after-clear-hover.png` |
| Active | `after-active-height.png` |
| Disabled | `after-sub-display-dark.png` (3 faded attribute buttons) |
| Light theme | `before-main-light.png`, `after-main-light.png` |
| Mobile | `after-mobile-main-dark.png`, `after-mobile-sub-measurements.png` |
| Vanilla dark/light | `after-vanilla-dark.png`, `after-vanilla-light.png` |
| Vanilla injected by `Viewer.loadGUI` | `after-vanilla-loadgui.png` |
| Full icon set | `icon-set-current.png` |

Observed and accepted:

- All icons sharp at 20 px, centred in 36 px targets; no clipped SVG.
- Main bar 374 px wide at 390 px viewport (8 px margins), no overflow.
- Measurement sub-bar `scrollWidth 417` vs `clientWidth 372` on mobile: it
  scrolls horizontally, following WebODM's `overflow-x: auto` pattern. It does
  not overflow the viewport.
- Native browser tooltips are not part of page pixels and cannot be captured by
  headless screenshots; tooltip text binding is verified via DOM attributes.

## 7. Functional verification

At `cd28b896` (before upstream removed `tests/browser`), `toolbar-audit.spec.ts`
asserted, against the live viewer:

- all main/sub buttons: SVG present, no text, 36×36, stroke `1.75`, non-empty
  tooltip; theme icon changes and light token `#f1f5f9`;
- navigation: orbit/earth/flight/helicopter controls, active state, perspective
  ↔ orthographic (`cameraMode` 0/1), top view pitch `-π/2`;
- display: elevation/rgba attribute changes, EDL toggle, unsupported attributes
  disabled;
- clipping: real screen-box drag (view unchanged), `clipBoxes`/volume creation,
  rendered point-pixel density inside >2× outside under `SHOW_INSIDE` and the
  reverse under `SHOW_OUTSIDE`, `ClipTask` 0/1/2/3, `ClipMethod` 0/1, full-frame
  recovery after `removeAllClipVolumes`;
- measurement creation flags for Point, Distance, Area, Circle, Height, Angle,
  Azimuth (`show*`, `maxMarkers`, `closed`), active state, Escape cleanup;
- Clear removes all measurements; volume/profile/POV creation and cancellation.

Manual fullscreen check: entered `potree_container.potree-viewer`, button became
"Exit fullscreen" with minimize icon, exited successfully, no page errors.

## 8. Commands and results

| Command | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `npm run build` | pass (ESM/CJS + d.ts) |
| `npm test` (rebased tree) | 47 files, 271 tests pass |
| `npm run lint` | 4 pre-existing warnings (`core/types.ts`, `Annotation.ts`, `viewer.ts`), no errors |
| `npx playwright test … ui.spec.ts toolbar-audit.spec.ts` | 3 passed at `cd28b896`; harness removed upstream in `7411a5fb` |

## 9. Acceptance matrix

| Requirement | Status | Evidence |
| --- | --- | --- |
| Check local icon inventory and existing toolbar code | VERIFIED | 88 entries inspected (70 SVG, 16 PNG, plus matcap assets); both toolbar implementations read |
| Reference Potree/WebODM source and record commits/paths | VERIFIED | Section 2 |
| Tool-by-tool reference comparison | VERIFIED | Section 3 |
| Replace all sub-toolbar text with SVG | VERIFIED | 0 text nodes; 100% SVG; capture metrics |
| Full tooltip name on hover | IMPLEMENTED_UNVERIFIED (visual) | `title`/`aria-label` present for every button; native OS tooltip not capturable headlessly — see remaining work |
| Unified 24×24 / 1.75 / currentColor set | VERIFIED | DOM `stroke-width` audit |
| Clear/remove destructive state | VERIFIED | Computed hover `rgba(239,68,68,.18)`, text `rgb(239,68,68)`; `after-clear-hover.png` |
| 36×36 buttons, padding, dividers | VERIFIED | Metrics + screenshots |
| Sub-toolbar alignment below main | VERIFIED | Screenshots |
| React/Vanilla equivalent design language | VERIFIED | Shared paths, same 20/36 px, unit test |
| Dark/light, desktop/mobile | VERIFIED | Screenshots + theme token test |
| Active state synced to viewer | VERIFIED | Browser assertions for nav/display/clip |
| Disabled state | VERIFIED | Three disabled display attributes in live UI |
| Functional measurement/clipping/navigation/camera/display/clear | VERIFIED | Browser audit at `cd28b896`: real screen clip + pixel-density inside/outside + recovery (screenshots retained) |
| Non-toolbar consumers of icon modules | VERIFIED | Unit suite includes panels/inspector imports |
| Before/after screenshots | VERIFIED | Separate `HEAD` worktree, same dataset/viewport; `after-clip-{inside,outside,removed}.png` |
| Vanilla screenshot | VERIFIED | Isolated class harness; class unit test |
| Vanilla full `loadGUI` integration | IMPLEMENTED_UNVERIFIED | `loadGUI` injected the 9-button icon toolbar over a live point cloud (`after-vanilla-loadgui.png`); the GUI callback never completes because of a pre-existing `VRButton.createButton(...).then is not a function` error outside this scope |
| Typecheck/build/tests | VERIFIED | Section 8 |

## 10. Remaining work / limits

1. **Native tooltip pixels.** Chromium's native `title` popup is outside the page
   and absent from screenshots. Next step: hover each control in a headed
   session and capture the OS window, or replace `title` with a custom tooltip
   layer (not done because the scrollable toolbar would need an overflow-safe
   portal and both references use native titles).
2. **Vanilla `loadGUI` callback.** A real page was run against the local cloud:
   `loadGUI` injected the 9-button toolbar and its titles were correct, but the
   callback throws at `VRButton.createButton(...).then is not a function`
   (pre-existing, unrelated to icons). Next step: fix/guard the VRButton return
   value, then repeat the measurement/clip functional checks against the flat
   toolbar. The toolbar class itself is covered by jsdom and screenshots.
3. **Mobile sub-bar.** It scrolls (417 px content in 372 px). Kept intentionally
   to preserve 36 px touch targets; reducing to 32 px would fit measurements but
   break size consistency.
