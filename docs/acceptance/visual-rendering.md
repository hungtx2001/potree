# Visual rendering acceptance — hardware

Date: 2026-12-13
GPU: RTX 2060, ANGLE/D3D11, Chromium 160.0.8195.19
Harness: `benchmarks/visual.mjs` + `tests/browser/visual.html` / `visual-main.js`
Artifact: `benchmarks/results/visual-2.0.0-alpha.1-rtx2060-2026-12-13T12-46-39-634Z/`
(`visual.json`, `visual.html`, 14 PNG frames)

## 1. What is asserted

A rendered frame is measured, not assumed. The page fits the cloud, waits for
loaded nodes, settles, then the runner reads the framebuffer back into a 320 px
wide 2D canvas and computes coverage (pixels differing from the corner clear
colour), distinct quantised colours, mean luminance, a 32-bin luminance
histogram and a pixel hash.

Result: **57 / 57 checks pass on the physical GPU**, 14 frames, zero page or
console errors.

| Scenario | Coverage | Distinct colours | Mean luminance | Clear colour |
| --- | ---: | ---: | ---: | --- |
| reference (RGBA, fixed size 1) | 0.871 | 1041 | 98.0 | 64,79,85 |
| edl-on | 0.881 | 923 | 94.2 | 64,79,84 |
| attenuated | 0.859 | 1042 | 98.0 | 64,80,85 |
| adaptive | 0.881 | 1045 | 98.0 | 64,79,84 |
| big-points (size 3) | 0.880 | 1148 | 100.0 | 64,79,84 |
| elevation | 0.871 | 640 | 98.5 | 64,79,85 |
| intensity | 0.858 | 120 | 95.4 | 64,80,85 |
| classification | 0.836 | 33 | 95.8 | 65,80,86 |
| clip | 0.867 | 215 | 92.0 | 64,79,85 |
| background-white | 0.197 | 1095 | 236.2 | 255,255,255 |
| orthographic | 0.867 | 1052 | 99.8 | 64,80,85 |
| high-dpi (DPR 2) | 0.789 | 1044 | 98.0 | 66,81,86 |
| zoomed-out (radius ×3) | 0.803 | 1044 | 98.0 | 66,80,86 |
| zoomed-out-big (radius ×3, size 3) | 0.872 | 1141 | 100.0 | 64,79,85 |

## 2. Mode-differentiation checks

These prove the mode actually changes the image, instead of trusting a boolean
flag or a clean console:

| Check | Evidence |
| --- | --- |
| EDL changes the frame | hash 3499188988 vs 4141644193 |
| EDL darkens creases | mean luminance 94.20 < 97.96 |
| Attenuated sizing changes the frame | coverage 0.859 vs 0.871, hash differs |
| Adaptive sizing changes the frame | hash differs |
| Bigger points cover more pixels | 0.872 vs 0.803 (zoomed-out pair) |
| Elevation vs intensity | histogram distance 0.081 |
| Elevation vs classification | histogram distance 0.169 |
| Intensity vs classification | histogram distance 0.131 (their average colour is identical — a full-coverage frame averages to the same grey — so the luminance histogram is the discriminator) |
| Reference vs elevation | histogram distance 0.086 |
| Reference vs classification | histogram distance 0.125 |
| Clipping removes points | coverage 0.871 → 0.867 and distinct colours 1041 → 215 |
| White background | clear colour 255,255,255 |
| Orthographic camera | coverage 0.867 vs 0.871, hash differs |

## 3. Defects and limits found here

| Item | Finding | Action |
| --- | --- | --- |
| `?pointSize`, `?material`, `?pointSizing`, `?opacity`, `?quality` | `TypeError: this.setPointSize is not a function` thrown from `Viewer.loadSettingsFromURL()` inside the constructor — the URL parameter documented by the 1.x examples crashed the viewer | fixed: five setters implemented (`setPointSize`, `setPointSizing`, `setOpacity`, `setMaterial`, `setQuality`); the benchmark page passes `?pointSize=` and now renders |
| Classification colour variety | 33 distinct quantised colours, not a bug: the ASPRS LUT has ~20 categories plus background | threshold lowered to 20 for that scenario, with the reason recorded |
| High-DPI | canvas stays at CSS resolution with `devicePixelRatio = 2`; `setPixelRatio` is never called, exactly as in Potree 1.8.0 | recorded as a **known limitation** (1:1 rendering); changing it would alter point-size semantics and needs a separate design review |
| per-frame colour average | intensity and classification average to the same grey | added a luminance histogram to the measurements; average colour is no longer used alone |

## 4. What still needs human eyes (MANUAL_VISUAL_REVIEW)

The measurements prove the modes differ and are not blank, not that they look
right. Inspect these frames in the artifact directory:

1. `reference.png` — colour balance, no banding, no missing quadrant.
2. `edl-on.png` — EDL halos are smooth, edges crisp, no ringing artefacts.
3. `elevation.png` — gradient direction (low = one end, high = other) sensible.
4. `intensity.png` — contrast acceptable for this scan.
5. `classification.png` — ground/vegetation/building classes plausible.
6. `clip.png` — the crop cuts a clean polygon, no stray points outside it.
7. `orthographic.png` — no perspective distortion.
8. `high-dpi.png` — softness at DPR 2 is expected, confirm it is tolerable.
9. Depth ordering and occlusion: orbit the demo and check that nothing shows
   through a nearer surface.
10. Z-fighting/flicker: pan slowly along the ground plane and watch for shimmer.

A short checklist for the interactive demo is in `final-pc-acceptance.md` §7.

## 5. Not covered

- Transparency/weighted splat blending: the local fixture is opaque; no
  high-quality splat dataset is in the repo.
- Point picking pixels: exercised by the functional browser suite, not by this
  frame-diff harness.
- Shader compile/link errors: a failed program would produce a blank frame and
  fail the coverage check; no page or console errors were observed, and
  `scene.programs` stayed at 1.
