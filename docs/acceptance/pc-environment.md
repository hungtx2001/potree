# PC environment and hardware acceleration — Potree 2.0

Date: 2026-12-13
Repo: `hungtx2001/potree`, branch `refactor/npm-package`, HEAD `7540325f`
Package: `potree2@2.0.0-alpha.1`

This document records the Windows machine the hardware acceptance ran on, the
browser that was actually used, and the proof that the browser rendered on the
physical GPU rather than a software rasteriser.

## 1. Host

| Item | Value | Source |
| --- | --- | --- |
| OS | Microsoft Windows 10 Pro, 10.0.19045 (x64) | `Win32_OperatingSystem` |
| Machine | ASUS, "System Product Name" | `Win32_ComputerSystem` |
| CPU | 12th Gen Intel Core i5-12400F | `Win32_Processor` |
| CPU cores / threads | 6 / 12 | `Win32_Processor` |
| RAM | 16,983,838,720 bytes (15.82 GiB) | `Win32_ComputerSystem.TotalPhysicalMemory` |
| GPU | NVIDIA GeForce RTX 2060 | `nvidia-smi`, `Win32_VideoController` |
| Dedicated VRAM | 6,144 MiB (reported as 4,293,918,720 by `Win32_VideoController`, a 32-bit WMI limit) | `nvidia-smi --query-gpu=memory.total` |
| GPU driver | 560.94 (WMI `32.0.15.6094`) | `nvidia-smi` |
| Display | NVIDIA adapter, 1920×1080 @ 143 Hz | `Win32_VideoController.CurrentRefreshRate` |
| Second display adapter | "SudoMaker Virtual Display Adapter" @ 60 Hz, not the WebGL renderer | `Win32_VideoController` |
| Disk | C: 72.4 GB free / D: 162.8 GB free | `Get-PSDrive` |
| Node.js | v24.23.0 | `node -v` |
| npm | 11.21.3 | `npm -v` |
| Git | 2.45.1.windows.1 | `git --version` |
| Chrome (installed) | 158.0.8127.108 | file version |
| Edge (installed) | 159.0.4402.55 | file version |
| Browser used for acceptance | Playwright Chromium 160.0.8195.19 (`channel: 'chromium'`, headless new mode) | `playwright install chromium` |

The installed Chrome/Edge builds are not used by the harness; every number in the
reports comes from the Playwright Chromium build, because it is the only browser
whose version is reproducible from the lockfile.

## 2. Browser / WebGL diagnostics

Measured inside the benchmark page after the viewer created its context:

| Item | Value |
| --- | --- |
| WebGL version | `WebGL 2.0 (OpenGL ES 3.0 Chromium)` |
| GLSL version | `WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)` |
| Unmasked vendor | `Google Inc. (NVIDIA)` |
| Unmasked renderer | `ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001E89) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| ANGLE backend | Direct3D 11 (`vs_5_0 ps_5_0`) |
| Max texture size | 16,384 |
| Context attributes antialias | `false` (three.js requests the default; no MSAA on the swap chain) |
| `EXT_disjoint_timer_query_webgl2` | available — used for GPU frame time |
| Context lost | no |

## 3. Hardware-acceleration proof

Three independent signals; none of them alone is treated as proof:

1. **Renderer string.** `WEBGL_debug_renderer_info` reports the RTX 2060 through
   ANGLE/D3D11. The harness classifies a context as software when the string
   contains `swiftshader`, `software`, `llvmpipe` or `mesa offscreen`.
2. **Gate exit code.** `node benchmarks/run.mjs --require-gpu` exits `2` unless
   the renderer is hardware. It exits `0` on this machine
   (`benchmarks/results/2.0.0-alpha.1-rtx2060-*.json`, `renderer.hardwareAccelerated: true`).
3. **Sensor correlation.** `nvidia-smi` sampled at 1 Hz during the matrix run
   shows GPU utilisation, power draw and temperature moving with the scenarios
   (for example 51.7 % average / 73 % peak utilisation, 64 °C, 107 W during a
   5 s, 272,768-point frame window). A software rasteriser would leave the GPU
   idle at its 9–11 W idle draw.

Rejected: SwiftShader, Microsoft Basic Render Driver, WARP, CPU rasterisation.
The VPS artifacts (`-vps-*`) report `ANGLE (Google, Vulkan ... SwiftShader)` and
are kept separate from every PC number.

## 4. Environment defects found on Windows and fixed

| # | Symptom | Root cause | Fix |
| --- | --- | --- | --- |
| E1 | `npm run build` failed: `ENOENT ... 'D:\D:\DuAn\potree\dist\'` | `scripts/fix-cjs-types.mjs` used `new URL(...).pathname`, which keeps the leading slash before the drive letter on Windows | `fileURLToPath(new URL('../dist/', import.meta.url))` |
| E2 | `npm run typecheck` failed with 11 `TS2591 Cannot find name 'Buffer' / 'node:fs' / 'process'` | `@types/node` was only an optional peer, so a clean `npm ci` installed no Node types even though `tests/**` uses them | added `@types/node` to `devDependencies`; `tsconfig.json` restricts `types` to `node` + `vite/client` and maps `potree2/*` to `src/*` so typecheck no longer depends on a fresh `dist/` |
| E3 | `npm run test:browser` timed out waiting for the web server | Vite's default `localhost` host binds `[::1]` only on Windows, while Playwright polls `127.0.0.1` | explicit `server.host: '127.0.0.1'` in `tests/browser/vite.config.ts` (also unblocks the benchmark and matrix runners) |
| E4 | `?pointSize=`, `?material=`, `?pointSizing=`, `?opacity=`, `?quality=` crashed the viewer at construction | `Viewer.loadSettingsFromURL()` called `setPointSize`/`setMaterial`/`setPointSizing`/`setOpacity`/`setQuality`, none of which existed (the 1.x branch had the same latent bug) | implemented the five setters in `Viewer`; verified by the benchmark page, which passes `pointSize` in its URL |
| E5 | No Playwright browser installed | fresh machine | `npx playwright install chromium` (Chromium 160) |
| E6 | Packed TypeScript consumer: `Cannot find namespace 'NodeJS'` in `dist/viewer/profile.d.ts` | after E2, `setTimeout` infers `NodeJS.Timeout`, which leaked into the library declarations | declaration build uses `tsconfig.build.json` with `types: ["vite/client"]` only |
| E7 | `scripts/verify-package.mjs` reported every dist entry as missing from the tarball | Windows `tar` output ends lines with CRLF | split the listing on `/\r?\n/` |
| E8 | Packed-consumer browser check: `preview server did not start` | `vite preview` binds `::1` for `localhost` on Windows | `--host 127.0.0.1` on the preview spawn |

## 5. Reproduction

```powershell
npm ci
npx playwright install chromium
npm run build
npm run test:browser
npm run benchmark:pc -- --label rtx2060 --cycles 3
npm run benchmark:matrix -- --label rtx2060 --suite core --repeat 3
npm run benchmark:visual -- --label rtx2060
npm run benchmark:matrix -- --label rtx2060 --suite stress --cycles 500
npm run benchmark:matrix -- --label rtx2060 --suite soak --soak-minutes 30
npm run benchmark:legacy -- --label rtx2060 --cycles 3
# packed-consumer matrix (installs the real tarball into fresh projects)
POTREE_BROWSER_GPU=1 node scripts/verify-package.mjs
```

Artifacts land in `benchmarks/results/` (JSON + HTML + PNG). Each artifact records
the commit, the dataset, the scenario parameters and the sensor samples.
