# Final acceptance

## Result

Work order complete within the documented limits. No reproducible crash found in
this audit remains open; the remaining FAIL/PARTIAL entries are reachability or
feature gaps explicitly recorded below, not silent passes.

## Required gates

| Gate | Result | Evidence |
|---|---|---|
| All supported tools in coverage matrix | PASS | 71 rows, `tool-coverage-matrix.md` |
| Reproducible crashes fixed | PASS | 6/6, `defect-registry.md` C1-C6 |
| Open defects not marked PASS | PASS | O1-O10 listed; matrix uses PARTIAL/FAIL/UNSUPPORTED/BLOCKED |
| Independent measurement/math tests | PASS | `mathematical-validation.md`, 29 measurement tests |
| Rendering visual evidence | PASS | toolbar screenshots, georef clip, consumer mounts; software GL |
| No regression in previously working features | PASS | 276 Vitest tests, 13 Playwright tests |
| `npm run typecheck` | PASS | no output |
| `npm run build` | PASS | dist ESM |
| `npm test` | PASS | 47 files / 276 tests |
| Browser E2E on final HEAD tree | PASS | 13/13 in 4.4 min |
| Consumer integration for affected APIs | PASS | tarball Node/TS/Vite vanilla+React |
| No uncaught console/page errors | PASS | each browser test asserts empty arrays |
| npm publish / release tag | NOT PERFORMED | explicitly excluded |

## Status totals

- PASS: 57
- PARTIAL: 6
- UNSUPPORTED: 4
- BLOCKED: 1
- FAIL: 3 (open, documented)

## Open gaps and why they are not PASS

1. **Clip project serialization (V13 / O1).** Polygon clips and clip
   task/method are not saved. Reproducible by save→reload. Requires a small
   serializer extension; not a crash. No PASS claim.
2. **Direct profile cancellation (P06 / O7).** The React path cleans incomplete
   profiles; direct `ProfileTool` API consumers do not. Requires moving cleanup
   into the tool.
3. **Delete key / canvas selection / transform tool (S03-S05 / O8).** No object
   registers a `select` listener and no `delete` listener exists. These are
   unreachable/unsupported UI features, not crashes; inspector deletion works.
4. **HQ shape/opacity (R03 / O2).** HQ forces circles and overrides opacity;
   controls are not disabled in HQ.
5. **Classification on a cloud without the attribute (R11 / O5).** Hiding class 0
   can cull the whole cloud because the shader samples an unbound attribute.
6. **LAS/LAZ GPS time, EPT/COPC normals/extras (R13/R14 / O3/O4).** Data is not
   uploaded/decoded; modes are present but not usable.
7. **Cesium control handoff (N09 / O10-related).** Switching away now destroys
   `CesiumControls`; live Cesium E2E is blocked because no Cesium runtime is in
   the browser fixture. Presets/fit are still overwritten in Cesium mode.
8. **Native tooltip pixels (O9).** Binding verified via `title`/`aria-label`; OS
   popup cannot be captured headlessly.
9. **Vanilla `loadGUI` callback (O10).** Pre-existing `VRButton.createButton(...)
   .then` error aborts legacy bootstrap after toolbar creation. The toolbar class
   itself is covered in jsdom and screenshots.

## Verification commands (final tree)

```text
npm run typecheck
npm run build
npm test
npx playwright test -c tests/browser/playwright.config.ts
```

Optional physical-GPU/visual acceptance remains a PC task (`POTREE_BROWSER_GPU=1`
is wired in the Playwright config but was not run here).
