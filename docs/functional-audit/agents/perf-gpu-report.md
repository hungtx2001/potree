# GPU / material audit — PotreeRenderer, StandardRenderer, EDLRenderer, PointCloudMaterial

Repo: `/home/ubuntu/dev/potree`, source at HEAD `24ebc913` (audited from a clean worktree of that
commit; the main checkout was being edited concurrently by other agents). Report only — no source,
test or doc changes were made apart from this file.

## Method

* Harness: `tests/browser/benchmark.html` + `benchmark-main.js`, served by Vite with the repo
  `dist` build. Dataset `/pointclouds/lion_takanawa/cloud.js` (167 visible nodes, ~273k points
  after `fitToScreen`) and `/pointclouds/vol_total/cloud.js` (42 nodes, ~500k points).
* The harness' own draw instrumentation (`instrumentDrawCalls`, `benchmark-main.js:44-73`) was
  used for draw-call/point counts. In addition, a Playwright probe wrapped the **live WebGL2
  context instance** (not the prototype) to count every GL call in the `frames` stage:
  `drawArrays`, `drawElements`, `uniform*`, `vertexAttribPointer`, `enableVertexAttribArray`,
  `bindBuffer`, `bindVertexArray`, `useProgram`, `bindTexture`, `activeTexture`,
  `texParameteri`, `texImage2D`, `bufferData`, `clear`, `viewport`.
* Renderer: Chrome + ANGLE/SwiftShader (software), 1280×720. **Timings are not representative of
  a GPU; call counts and ratios are.** All runs report `errors: []`.
* Per-frame numbers below are counters divided by the harness frame count; harness counters and
  the probe cover the same window, so both carry a ~±7% boundary error and are reported as
  measured, not as exact constants.

### Measured baseline (lion_takanawa, EDL off)

| metric | per frame |
|---|---|
| points drawn (GL POINTS) | 290,953 |
| harness `drawCallsPerFrame` (drawArrays+drawElements) | 168 |
| `drawArrays` / `drawElements` | 178.1 / 1.07 |
| `uniformMatrix4fv` | 179.2 |
| other `uniform*` | 3.2 |
| `vertexAttribPointer` / `enableVertexAttribArray` / `bindBuffer(ARRAY_BUFFER)` | 892.8 / 890.7 / 893.9 |
| `bindVertexArray` | 182.4 |
| `useProgram` (of which `useProgram(null)`) | 4.27 (2.13) |
| `activeTexture` / `bindTexture` / `texParameteri` | 9.6 / 7.47 / 2.13 |
| `clear` / `texImage2D` / `bufferData` (steady state) | 2.13 / 0 / 0 |
| GPU median (SwiftShader) | 156.8 ms |

EDL on (`edl=1`, same 167 nodes): `drawArrays` 178.9, `drawElements` **2.14**, `clear` **4.29**,
`bindTexture` 8.57, `useProgram(null)` 2.14, GPU median 185.3 ms.
Adaptive point size (`sizeType=adaptive`): other `uniform*` **188.5**, `texParameteri` **6.5**,
`texImage2D` **1.08**, `bindTexture` 9.75 (vs 3.2 / 2.13 / 0 / 7.47 baseline).
vol_total (42 nodes, 500k points): `drawArrays` 49, GL points 582,013, `vertexAttribPointer`
198.3, `bindVertexArray` 53.7 — i.e. attribute re-specification scales with node count, not point
count.

`bufferData` is 0 at steady state; the 16–22/frame seen before a longer `settle` is node-streaming
churn (`Renderer.updateBuffer` re-uploads **all** attributes of a geometry when one attribute
version changes, `PotreeRenderer.ts:707-752`), not a per-frame cost.

## Findings

### F1. Shader source is rebuilt and re-linked every frame for every octree (high impact, no image change)

`src/core/rendering/PotreeRenderer.ts:1196-1252` — the `if (material.needsUpdate)` guard is
commented out (`//if(material.needsUpdate){` at line 1197), so every `renderOctree()` call per
frame:

* rebuilds the defines array and `definesString` (1198-1246) including
  `filterDefines(attributeSource)` and an O(nodes) scan for the first loaded geometry (1209-1221);
* re-inserts the defines into the full vertex shader (1051 lines) and fragment shader (111 lines)
  by regex `replace`, allocating ~50 KB of strings per shader (1226-1244);
* calls `shader.update()` → `linkProgram()` (1250), which at `PotreeRenderer.ts:154-175` does
  `gl.useProgram(null)` (line 164) *before* the cache lookup (line 166) and then immediately
  `gl.useProgram(shader.program)` after it (line 1276 of the same file).
  The cache key is the concatenation of both full shader sources (line 166), so a ~50 KB string is
  allocated per lookup as well.

Measured: `useProgram(null)` = 2.13/frame (one from this path, one from
`THREE.WebGLRenderer.resetState()`), `useProgram` = 4.27/frame; `compileLogs` 9–10 per process
(cache hits, so no actual recompiles, but the string work and the `useProgram(null)` round trip
happen every frame per material).

Expected effect: removes ~100 KB/frame of transient string allocation per point-cloud material
(GC pressure, main-thread jank at 60 fps) and one program unbind/rebind per octree per frame.
Fix: restore the `needsUpdate` guard (or a `definesVersion` counter — `cropVerticesVersion` already
exists as the pattern), and move `gl.useProgram(null)` below the cache lookup in `linkProgram`.
Image quality: unchanged — the exact same program object and defines are used.

### F2. VAO attribute state is re-specified for every node, every frame (high impact, no image change)

`src/core/rendering/PotreeRenderer.ts:1112-1131` (normal path) re-binds the VBO and calls
`gl.vertexAttribPointer` + `gl.enableVertexAttribArray` for every attribute of every node, although
`createBuffer()` (`PotreeRenderer.ts:657-702`) already stored exactly that state in the node's VAO,
and the only other writes (`updateBuffer()`, lines 707-752) also happen with the VAO bound.

Measured, lion (167 nodes): `vertexAttribPointer` 892.8, `enableVertexAttribArray` 890.7,
`bindBuffer(ARRAY_BUFFER)` 893.9 per frame ≈ **5.3 per draw call**, while only `bindVertexArray`
182.4 is required. vol_total (42 nodes): 198.3 attribute calls/frame ≈ 4.3 per draw. Scaling is
per node × attributes, so a 1M-point budget on a deeper octree multiplies this directly.

Expected effect: ~2.6k redundant GL calls/frame at 167 nodes, ~8k/frame at 500 nodes; all on the
CPU submission path. Fix: drop the `else` branch (lines 1112-1131); keep the `isExtraAttribute`
branch (1070-1110) which genuinely rebinds location 11, and keep `bindVertexArray` per node.
Validation: A/B pixel-diff with `visual.spec.ts` on lion + vol_total; VAO state is only mutated in
`createBuffer`/`updateBuffer`, both of which leave the pointer state for that VAO in place.
Image quality: unchanged (identical buffers, pointers, sizes, types).

### F3. Per-node allocations while clip polygons are active (medium; clip scenes only, no image change)

`src/core/rendering/PotreeRenderer.ts:864-902`: for **each node** it

* clones and multiplies a matrix per clip polygon (line 875),
* allocates `clipPolygonVCount` and `worldViewProjMatrices` arrays plus a `[].concat(...)` copy
  (867-881),
* allocates `new Float32Array(clipPolygonVertexStride * n)` and re-fills it from the markers
  (883-891) — this data is node-independent (marker positions only).

Everything except `proj * view * world` is constant across nodes; `world` is the only per-node
input. Expected effect: removes O(nodes × polygons) matrix clones, array copies and one typed-array
allocation per node per frame. Fix: hoist `clipPolygonVCount`, `flattenedVertices`, and
`proj.clone().multiply(view)` out of the node loop, reuse two `Matrix4` scratch objects and one
`Float32Array(16)` for the flattened WVPs. Image quality: unchanged (same uniforms, computed with
the same operand order).

### F4. Same allocation pattern in the shadow-map path, plus per-node constant uploads (medium; shadow scenes only)

`src/core/rendering/PotreeRenderer.ts:939-974`: per node it allocates a binding-point array
(946), a `new THREE.Matrix4()` per shadow map (962), two `[].concat` copies (964, 970), and
re-uploads `uShadowProj` (the light camera projection, constant for the frame) inside the node loop
(969-973), and re-uploads `uShadowColor` via `setUniform3f` (943). `PointCloudSM.setLight` also
creates a new `THREE.PerspectiveCamera` plus two `Vector3`s every frame
(`PointCloudSM.ts:31-48`).

Expected effect: per-node garbage proportional to nodes × shadow maps; one duplicate matrix upload
per node. Fix: hoist the binding points, the projection array and the shadow-color upload to
`renderOctree`, reuse one scratch `Matrix4` per shadow map. Image quality: unchanged.

### F5. EDL keeps a second full-size render target and clears it every frame (medium; no image change)

`src/core/rendering/EDLRenderer.ts:43-49` allocates `rtRegular` (viewport-size RGBA8 + an
`UnsignedIntType` depth texture) and never resizes/uses it for the final image; `clearTargets()`
(`EDLRenderer.ts:101-112`) clears it every frame (`renderer.clear(true, true, false)`, line 109),
and `renderer.clear()` runs from `viewer.renderDefault()` → `pRenderer.clear()`
(`src/viewer/viewer.ts:2926`).

The only consumer is the first `render.pass.scene` dispatch (line 238) passing
`renderTarget: this.rtRegular`; `VolumeTool.render()` (`src/core/tools/VolumeTool.ts:190-199`)
draws the volume overlay into that target, whose contents are **never sampled** — the EDL screen
pass reads `rtEDL` (lines 255-256), and the volume overlay is drawn to the screen by the *second*
`render.pass.scene` dispatch (line 270). So rtRegular costs one full-size color+depth allocation,
one viewport-sized clear per frame, and one useless volume draw per volume.

Measured: `clear` 4.29/frame with EDL vs 2.13 baseline; `drawElements` 2.14/frame (+1 full-screen
screen-pass quad) — the +2 clears per frame are rtEDL + rtRegular.

Expected effect: one viewport-sized RGBA8+depth allocation and one clear/frame removed;
no visible change (the target is write-only). Fix: delete `rtRegular`, `clearTargets()`'s second
clear, and the first dispatch's `renderTarget` argument (or the whole first dispatch, keeping the
one at line 270 that actually puts the overlay on screen). `resize()` calling `setSize` on both
targets per frame is harmless — `THREE.RenderTarget.setSize` is a no-op when dimensions match.
Image quality: unchanged. Risk: an external listener of `render.pass.scene` might consume
`renderTarget`; in-tree only `VolumeTool` does.

### F6. EDL shadow map is allocated eagerly and its attribute swap is broken for hidden clouds (correctness + memory)

* `EDLRenderer.ts:22` constructs `PointCloudSM` unconditionally, which allocates a 2048×2048
  `FloatType` RGBA target plus an `UnsignedIntType` depth texture and clears it
  (`PointCloudSM.ts:14-29`), even for scenes with no spot light. `setSize` is never called, so the
  target stays 2048² regardless of viewport.
* `EDLRenderer.ts:134-152`: `renderShadowMap` loops **all** `viewer.scene.pointclouds` setting
  `activeAttributeName = 'depth'` and `disableEvents()`, but restores only
  `visiblePointClouds` (lines 148-151). A hidden cloud is left permanently on the `depth`
  attribute with its change events muted.

Expected effect: ~16 MB color + 16 MB depth of GPU memory per viewer that enables EDL without
shadows; the restore loop is a functional defect (stale shader defines + muted `material_property_changed`
events for hidden clouds). Fix: create `PointCloudSM` on first shadow use, size it from the
viewport, and restore every entry of `originalAttributes` (not just visible clouds).
Image quality: unchanged for the allocation change; the restore fix changes only hidden-cloud
material state, which currently cannot render correctly anyway.

### F7. EDL per-frame shader-source churn in the point pass is the same as F1

`EDLRenderer.ts:205-221` sets `weighted`, `useLogarithmicDepthBuffer`, `useEDL`,
`screenWidth/Height`, `octreeSize`, `spacing` on each visible cloud every frame. All of these
setters are equality-guarded, so only the first frame triggers `updateShaderSource()`. The
remaining per-frame cost is F1 (unconditional relink inside `renderOctree`) — one `useProgram(null)`
per frame seen in the EDL run (2.14/frame). No separate action.

### F8. Adaptive point size uploads the visibility texture every frame (low; inherent)

`PotreeRenderer.ts:1170-1183`: with `PointSizeType.ADAPTIVE`, `computeVisibilityTextureData()` is
recomputed and the 2048×1 `visibleNodesTexture` is re-uploaded every frame
(`data.set(...)`, `needsUpdate = true`), plus ~1 uniform upload per node.
Measured (`sizeType=adaptive`, lion): `texImage2D` 1.08/frame, `texParameteri` 6.5/frame
(4 from the `DataTexture` path in `WebGLTexture.update`, 2 from the gradient wrap), other
`uniform*` 188.5/frame (≈1.1 per node), `bindTexture` 9.75/frame.

Expected effect: one 8 KB texture upload and ~4 `texParameteri` per frame — small but avoidable.
Fix: skip the texture upload when the computed offsets/indices are unchanged (compare a version
counter), and set the `DataTexture` parameters once at creation instead of on every `update()`.
Image quality: unchanged. (Adaptive is not the benchmark default; fixed-size mode shows
`texImage2D` 0.)

### F9. Negative results — no redundant uniform/texture uploads worth changing in fixed mode

Per-frame non-matrix uniform traffic is 3.2 calls at 167 nodes: `setUniform1f`/`setUniformBoolean`
cache by value (`PotreeRenderer.ts:302-334`), and the per-node uniforms used only by adaptive mode
(`uLevel`, `uFade`, `uNodeSpacing`, `uPCIndex`, `uVNStart`) are inactive in fixed mode, so the
lookups short-circuit. `Object.keys(material.uniforms)` (`PotreeRenderer.ts:1255`) still allocates
one ~50-entry array per octree per frame — a minor GC item, worth collapsing only if the texture
loop is touched for another reason. `texParameteri` 2.13/frame is the gradient wrap mode re-applied
every frame (`PotreeRenderer.ts:1452-1469`); it changes only when `elevationGradientRepeat`
changes, but the cost is 2 calls/frame. Not worth code.

`setUniformMatrix4` allocates `new Float32Array(value.elements)` per call
(`PotreeRenderer.ts:290-302`) — 4 per octree per frame + 1 per EDL frame
(`EDLRenderer.ts:250`); negligible, a reusable scratch array would remove it.

### F10. Draw-call structure (informational, not a defect)

One `drawArrays(POINTS)` per node (`PotreeRenderer.ts:1134`); 178/frame at 167 nodes,
290,953 points/frame, i.e. ~1,700 points/draw. `drawElements` 1.07/frame comes from the three.js
scene render in `StandardRenderer.render` (`StandardRenderer.ts:79`); worth noting only because it
means the three scene render adds ~1 draw/frame with no points. Reducing node draw calls (merging
buffers / multi-draw) would change the LOD/culling contract and is **not** proposed here.

Dead code: `StandardRenderer` constructs `dummyScene`/`dummyMesh` (`StandardRenderer.ts:13-21`)
that are never referenced after the constructor — an unused 2×2 sphere geometry and mesh material.
No per-frame cost, pure deadweight.

## Quality-impact statement

None of the proposed fixes changes the rendered image: F1-F4 upload the same program, uniforms and
buffers with the same values; F5 removes a render target whose contents are never sampled; F6's
allocation change only defers target creation, and its restore fix repairs hidden-cloud material
state. No recommendation lowers the point budget or the render resolution. The only correctness
issues found are in F6, plus `PotreeRenderer.ts:976-978`, which logs a missing geometry and then
dereferences it on the next line.

## Reproduction

```
cd /tmp/potree-audit-head2            # git worktree add --detach 24ebc913, node_modules symlink
npx vite build                         # dist used by the harness
npx vite --config tests/browser/vite.config.ts --port 4175
node /tmp/gpu-audit2.mjs 'http://127.0.0.1:4175/benchmark.html?dataset=/pointclouds/lion_takanawa/cloud.js&settle=5000&warmup=1500&duration=3000&budget=1000000'
# add &edl=1, &sizeType=adaptive; dataset=/pointclouds/vol_total/cloud.js for the 42-node case
```

The worktree and probe script were temporary and are not part of the repo.
