# Defect registry — PC acceptance round

Date: 2026-12-13 · Branch `refactor/npm-package` · HEAD `7540325f` + the changes below

Only defects found by *running* on this Windows PC are listed. VPS findings stay
in `final-vps-acceptance.md`, `architecture-review.md` and `gis-correctness.md`.

## Fixed in this round

| ID | Severity | Symptom | Root cause | Fix | Evidence |
| --- | --- | --- | --- | --- | --- |
| W1 | blocker | `npm run build` failed: `ENOENT ... 'D:\D:\DuAn\potree\dist\'` | `scripts/fix-cjs-types.mjs` used `new URL('../dist/', import.meta.url).pathname`; on Windows the pathname keeps a leading slash before the drive letter and `path.join` then doubles it | `fileURLToPath(new URL(...))` | build completes; `153 .d.cts` written |
| W2 | blocker | `npm run typecheck` failed with 11 × `TS2591 Cannot find name 'Buffer'/'node:fs'/'process'` on a clean `npm ci` | `@types/node` existed only as an optional peer of `@attw/cli`; npm 11 does not install optional peers, and `tsconfig.json` included `tests/**`, which uses Node built-ins | added `@types/node` to `devDependencies`; `types: ["node","vite/client"]`; `paths` maps `potree2/*` to `src/*` so typecheck no longer depends on a fresh `dist/` | `tsc --noEmit` exits 0 after `npm ci` |
| W3 | blocker | `npm run test:browser` timed out after 120 s: `Timed out waiting from config.webServer` | Vite's default `localhost` host binds `[::1]` only on Windows; Playwright polls `http://127.0.0.1:4173` | `server.host: '127.0.0.1'` in `tests/browser/vite.config.ts` (also fixes `benchmarks/run.mjs` and `matrix.mjs`, which poll 127.0.0.1) | 3/3 browser tests pass; matrix and visual runners start |
| W4 | high | Viewer constructor threw `TypeError: this.setPointSize is not a function` whenever the URL had `?pointSize=`, `?material=`, `?pointSizing=`, `?opacity=` or `?quality=` | `loadSettingsFromURL()` called five `Viewer` methods that never existed (the 1.x branch had the same latent bug) | implemented `setPointSize`, `setPointSizing`, `setOpacity`, `setMaterial`, `setQuality` | the benchmark page passes `?pointSize=1` and the `size-*` scenarios run; before the fix all three failed with that TypeError |
| W5 | high | Packed TypeScript consumer failed: `node_modules/potree2/dist/viewer/profile.d.ts(27,50): error TS2503: Cannot find namespace 'NodeJS'` | with `@types/node` installed, `setTimeout` inferring `NodeJS.Timeout` leaked a Node global into the library's `.d.ts` | `tsconfig.build.json` (`types: ["vite/client"]`) is now the declaration build config | `npx tsc --noEmit` in the packed consumer passes; `grep -c NodeJS dist/**/*.d.ts` = 0 |
| W6 | medium | `scripts/verify-package.mjs` reported every `package/dist/*` tarball entry as missing | Windows `tar` emits CRLF; the check compared `package/dist/potree.js\r` with `package/dist/potree.js` | split on `/\r?\n/` | 13/13 tarball checks pass |
| W7 | medium | Packed-consumer browser check failed: `preview server did not start` | `vite preview` without `--host` binds `::1`; the runner polls `127.0.0.1` | `--host 127.0.0.1` added to the preview spawn | rerun at final gates |
| W8 | medium | Benchmark harness reported `renderCalls: 0` and `avgFps` that did not depend on the workload | it read `three.renderer.info` (useless for Potree's raw GL draws) and timed `requestAnimationFrame` without instrumenting the GL context | draw calls and points are counted by patching `drawArrays`/`drawElements`; frame time is `EXT_disjoint_timer_query_webgl2` around `viewer.render()`; frames run uncapped | 168 draw calls / 272,768 points per frame at 1080p; GPU 0.37 ms |
| W9 | medium | `motion-pan` scenario measured an empty view (15 draw calls, 30,717 points) | the driver translated the camera outward until the cloud left the frustum | bounded lateral sweep that keeps the pivot | corrected value in the motion artifact |
| W10 | low | 500-cycle stress page timed out at 300 s | harness timeout was fixed at 300 s | timeout scales with `cycles` | 500-cycle runs complete |
| W11 | low | Soak artefacts could be lost if the page reloaded | the runner waited on one `waitForFunction` and kept samples only in the page | runner polls every 5 s and appends full sample series to `<scenario>.progress.jsonl`; `page.close()` is raced with a 30 s timeout | soak progress log present |
| W12 | low | `verify-package.mjs` exited 1 after 23/23 checks passed: `EPERM` removing the temp tree | Windows still held handles on the extracted consumer projects | cleanup retries (`maxRetries: 5`) and warns instead of failing | exit code 0 with all checks green |

## Found and deliberately not changed

| ID | Finding | Why not changed |
| --- | --- | --- |
| L1 | High-DPI renders at CSS resolution (`setPixelRatio` is never called; `devicePixelRatio = 2` still yields a 1280×720 canvas) | same behaviour as Potree 1.8.0; changing it alters point-size semantics and needs its own design review. Recorded as a limitation and measured in `visual-rendering.md` |
| L2 | `webglcontextlost` only logs a message; no `preventDefault`, no restore path | recovery is not a supported feature; documenting is honest, inventing one is out of scope |
| L3 | `PointCloudOctree.getPointsInProfile` synchronous branch is broken (VPS D9) | needs an API redesign; the callback path is used by the viewer and is verified |
| L4 | `Measure.showAzimuth` is inert (VPS D8) | feature work, not an acceptance fix |
| L5 | Per-process GPU memory and Chrome RSS are not observable on Windows/ANGLE | reported as `NOT_SUPPORTED`, never estimated |
| L6 | Heap slope of ~18 KB per load/dispose cycle within one viewer session | the 200-cycle control returns to baseline mid-run and `destroy()` returns to baseline; classified as allocator retention. Watch item, not a proven leak |

## Harness bugs that invalidated a run (process notes)

| ID | What happened | Resolution |
| --- | --- | --- |
| H1 | The first core matrix ran against a stale `dist/` built before W4, so `size-*` scenarios threw | rebuilt `dist/` and reran the whole matrix; no numbers from the stale run are reported |
| H2 | A soak run was aborted when `npm run build` (for W5) rewrote `dist/` and Vite HMR reloaded the page | soak rerun with no concurrent build; the runner now writes progressive samples so a reload cannot lose the series |
| H3 | A diagnostic run stalled because an edit left `benchmark-main.js` syntactically invalid (500 from Vite) | brace fixed; `esbuild --format=esm` syntax check added to the workflow |
