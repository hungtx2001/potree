# Manual visual review checklist

Automated checks (`visual-rendering.md`) prove the modes render and differ.
They cannot judge whether the result *looks* right. This is the short checklist
for the user, with everything needed already in the repository.

## Start the demo

```powershell
cd D:\DuAn\potree
npm run dev
# open http://localhost:5173/
```

The page loads `pointclouds/vol_total/cloud.js` and wires the full React UI
(toolbar, property panels, measurement, profile, volume, clipping, annotations).

## Frames to inspect (no interaction needed)

Open `benchmarks/results/visual-2.0.0-alpha.1-rtx2060-2026-12-13T12-46-39-634Z/visual.html`
and look at the 14 frames, or open the PNGs directly:

| Frame | Look for |
| --- | --- |
| `reference.png` | Full cloud, no black quadrant, no banding, colours plausible |
| `edl-on.png` | Creases and silhouettes readable; halos smooth, no ringing |
| `elevation.png` | Gradient runs low→high consistently, no banding |
| `intensity.png` | Contrast usable, not washed out or crushed |
| `classification.png` | Ground/vegetation/building classes plausible, not all one colour |
| `clip.png` | Crop edge is clean, no stray points outside |
| `orthographic.png` | No perspective convergence |
| `high-dpi.png` | Slightly soft at DPR 2 is expected (documented limitation) |

## Interactive checks (3–5 minutes)

1. **Orbit** (left-drag): no flicker, no popping gaps, no z-fighting on the
   ground plane.
2. **Zoom** (wheel): points stay anchored; LOD changes are smooth, not jumps.
3. **Pan** (right-drag): no stitching or swimming of the cloud.
4. **Depth/occlusion**: hide part of the cloud behind a nearer surface; nothing
   should show through.
5. **Point size**: switch fixed ↔ adaptive; sizes change smoothly.
6. **EDL**: toggle the EDL checkbox; shading appears/disappears without artefacts.
7. **Measurement**: place a distance, a height, an area and an angle; the labels
   match the number of markers and stay attached while orbiting.
8. **Profile**: draw a profile; the window shows a filled strip and the axis
   labels are legible.
9. **Volume**: place a box volume; the result label moves with the box.
10. **Clipping**: add a box clip; clipped points disappear cleanly, no halo.
11. **Annotations**: click a label; the camera flies to its view marker.
12. **Scene switch / reload**: load a second cloud, remove it, and confirm the
    canvas is not left blank.

## Report back

Reply with "visual OK" or a list of frames/steps that look wrong. Anything that
fails here becomes a `MANUAL_VISUAL_REVIEW` finding in
`final-pc-acceptance.md`, not a silent pass.
