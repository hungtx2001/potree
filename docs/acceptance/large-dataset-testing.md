# Large dataset acceptance — hardware

Date: 2026-12-13
Branch `refactor/npm-package`, HEAD `7540325f`
GPU: RTX 2060, Chromium 160 (ANGLE/D3D11)

## 1. What is in the repository

| Fixture | Format | Size on disk | Note |
| --- | --- | ---: | --- |
| `lion_takanawa` | Potree 1.x `cloud.js` + `.bin` | 4.7 MB | 272,768 points across 167 visible nodes |
| `lion_takanawa_las` | Potree 1.x `cloud.js` + `.las` nodes | 8.6 MB | 341,989 points, 200 visible nodes |
| `lion_takanawa_laz` | Potree 1.x + `.laz` nodes | 2.3 MB | same cloud, LAZ nodes |
| `lion_takanawa.copc.laz` | COPC | 2.7 MB | range-request COPC |
| `lion_takanawa_ept_bin` | EPT (binary) | 13 MB | |
| `lion_takanawa_ept_laz` / `_laz_14` / `_zst` | EPT (laz / laz 1.4 / zstd) | 2.7–4.1 MB | |
| `vol_total` | Potree 1.x | 7.7 MB | used by the dev demo |
| USGS `CA_SanFrancisco_1_B23` | EPT, remote HTTPS | 13,088,433,078 points | streamed, nothing stored |

There is **no** dataset with ≥100 M points committed, so "hundreds of millions /
billions" is exercised only by streaming the remote EPT. The claim below is
scoped accordingly.

## 2. Format matrix

`tests/browser/browser.spec.ts` loads every committed format through the packaged
viewer, waits for non-root nodes, and asserts that the framebuffer changes by
more than 200 pixels against a no-cloud baseline:

| Dataset | Result |
| --- | --- |
| Potree 2.0 (`metadata.json`) | PASS — non-root node loaded, level > 0 |
| Potree 1.x `cloud.js` | PASS |
| Potree 1.x `.las` nodes | PASS |
| Potree 1.x `.laz` nodes | PASS |
| COPC `.copc.laz` (range requests) | PASS |
| EPT binary | PASS |
| EPT laz | PASS |
| EPT zstd | PASS |
| LAS direct decode (`LASFile`) | PASS |
| Remove cloud → canvas returns to baseline | PASS |

Decorated with a hardware GPU in the final gate run (`POTREE_BROWSER_GPU=1`), the
same three tests pass, so format support is not a SwiftShader artefact.

## 3. Streaming a 13-billion-point dataset

Dataset: `https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_SanFrancisco_1_B23/ept.json`
(EPSG:3857, 128-node span, CORS enabled). Served over HTTPS range requests; the
viewer never downloads the whole dataset.

| Metric | Budget 2 M | Budget 10 M |
| --- | ---: | ---: |
| `loadPointCloud` promise | 649 ms | 652 ms |
| First visible points | 891 ms | 938 ms |
| Points per frame (measured GL) | 866,039 | 632,130 |
| Visible nodes | 82 | 74 |
| avg FPS / GPU frame | 1169 / 0.575 ms | 1016 / 0.467 ms |
| GPU utilisation (avg) | 75 % | 70 % |

The 10 M budget renders fewer points than the 2 M budget inside the 6 s settle
window: node arrival is network-bound, and the camera fit happens before the
deeper hierarchy is available. This is a test-window limit, and no claim is made
that the client can hold 10 M points from a fast local server.

## 4. What was verified, and what was not

Verified on hardware:
- Streaming from zero to ~0.9 M rendered points with no errors, no stalls.
- COPC range-request loading (2.7 MB fixture) and EPT laz/zstd/binary decoding.
- Multiple clouds in one viewer (`multi-cloud-2/3`: 401/601 draw calls,
  683,978/1,025,967 points, linear GPU cost).
- Dataset removal returns the canvas to the baseline (`browser.spec.ts`).
- Point-budget saturation on a small fixture: configured budget vs actually
  rendered points are reported separately in `gpu-benchmark.md`.

NOT_TESTED:
- A 100 M–1 B point dataset served from localhost (none available; disk and
  network cost not justified).
- LOD transition smoothness while streaming at gigabit rates.
- Cache eviction under memory pressure (the LRU count stayed bounded at 87–167
  entries across 200 reload cycles, which is the only direct evidence).
- Cancellation mid-stream of a 13 B dataset (unit-tested at the loader level,
  not exercised over the network).

## 5. Artifacts

- `benchmarks/results/matrix-2.0.0-alpha.1-rtx2060-2026-12-13T12-23-55-096Z/`
  scenarios `remote-ept-2m`, `remote-ept-10m`, `multi-cloud-2/3`,
  `budget-500000 … budget-20000000`.
- `tests/browser/test-results/` — screenshots from the functional suite.
