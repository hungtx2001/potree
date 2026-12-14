# Physical-GPU acceptance (Windows PC)

Status: **NOT RUN**. No physical-GPU result exists yet.

All browser evidence recorded in this repository so far is **software WebGL**
(ANGLE/SwiftShader on Linux). SwiftShader proves the WebGL 2 code path and the
test suite, but it is **not** physical-GPU acceptance and must not be reported
as a GPU PASS.

## What a passing run must show

1. The WebGL 2 renderer is a real GPU adapter (NVIDIA/AMD/Intel), not
   `SwiftShader`, `llvmpipe`, or another software rasterizer.
2. The full browser suite passes on that adapter, including the N09 Cesium
   handoff (`camera-cesium.spec.ts`).
3. The machine has the latest vendor driver and a Windows GPU with WebGL 2
   support (Chrome/Chromium current stable).

## Prerequisites

- Windows 10/11 PC with a physical GPU and current OEM/vendor driver.
- Node.js `>=20.19.0` (includes `npm` and `tar`-free provisioning; the Cesium
  cache uses `npm install --prefix`, not shell extraction).
- Git checkout of this branch, clean worktree.
- Network access for `npm ci` and the one-time Cesium 1.127 download.

## Steps (PowerShell)

```powershell
git clone <repo-url> potree
cd potree
npm ci
npm run build

# 1. Prove the adapter is physical, not SwiftShader.
$env:POTREE_BROWSER_GPU = '1'
node scripts/gpu-probe.mjs --require-hardware
# Expected: renderer contains the GPU model (e.g. "ANGLE (NVIDIA ... Direct3D11 ...)")
# and the command exits 0. A SwiftShader line makes it exit 1.

# 2. Provide the optional Cesium runtime for the N09 test.
#    Default cache: <repo>\.cache\cesium\cesium-1.127.0
npm run cesium:prepare
# Optional custom cache (must contain no spaces is NOT required; use a local path):
# $env:POTREE_CESIUM_CACHE = 'D:\potree-cache\cesium'
# $env:POTREE_CESIUM_VERSION = '1.127.0'

# 3. Run the complete browser suite on the physical adapter.
$env:POTREE_BROWSER_GPU = '1'
npm run test:browser
```

Notes:

- `npm run test:browser` builds, provisions Cesium when missing, then runs
  `tests/browser/*.spec.ts` with the GPU launch flags from
  `POTREE_BROWSER_GPU=1`.
- `npm run test:cesium` runs only the camera/Cesium spec on the same adapter.
- The Cesium cache lives under `.cache/cesium` (gitignored) and never touches
  the shared `node_modules`. Override with `POTREE_CESIUM_CACHE`; paths with
  spaces are passed as a single argv element and are safe.
- Keep the probe output and the Playwright output as evidence.

## Evidence to attach

| Item | Command | Result |
| :--- | :--- | :--- |
| GPU adapter | `node scripts/gpu-probe.mjs --require-hardware` | _pending_ |
| Browser suite | `npm run test:browser` with `POTREE_BROWSER_GPU=1` | _pending_ |
| N09 spec | `npm run test:cesium` with `POTREE_BROWSER_GPU=1` | _pending_ |

Record the raw renderer string, the driver version, OS build, Chromium version,
and the Playwright summary. Only then change Status to PASS.

## Software-WebGL reference (Linux, not acceptance)

```sh
# Recorded in this branch's validation report:
node scripts/gpu-probe.mjs
# renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)
npm run test:browser
```

This run validates the code path only. It does **not** verify physical-GPU
rendering, driver quirks, or Windows D3D11/ANGLE behavior.
