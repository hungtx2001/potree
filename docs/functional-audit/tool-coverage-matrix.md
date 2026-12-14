# Functional coverage matrix

Status rules: PASS requires real browser input where a user path exists and a
checked business result; PARTIAL means happy path works but a named lifecycle or
UI path remains broken; UNSUPPORTED means no reachable UI/engine path;
BLOCKED means the environment cannot exercise it; FAIL is a reproducible broken
required behavior still open.

Reference abbreviations: P1 = Potree 1.8/upstream sidebar; W = WebODM viewer;
TS = Three.js scene/material semantics. All file paths are in this repository.

| ID | Tool | Reference | UI wiring | Real interaction | Correctness | Math | Cancel/reset | Cross-tool | Dataset | Regression | Evidence | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| M01 | Point measurement | P1 point | React Measurements → Point coordinates | click on cloud | one marker + coordinate label | raw x/y, z unit conversion | Escape/right-click removes point | starts after other tool | lion | `functional.spec.ts`, `measure.test.ts` | browser + unit | PASS |
| M02 | Distance | P1 distance | React distance | 3 real clicks + right click | polyline length | 3D Euclidean sum; 3-4-5 and 500k offset | incomplete removal; Escape | switch mid-insert | lion | functional, measure | browser + unit | PASS |
| M03 | Area | P1 area | React area | 3 clicks + right click | closed polygon area/perimeter | fan/Newell; 100/40 | incomplete removal | profile switch | lion | functional, measure | browser + unit | PASS |
| M04 | Circle | P1 circle | React circle | 3 clicks | circle center/radius | circumcenter; degenerate → hidden | Escape removes | after clip | lion | functional, measure | browser + unit | PASS |
| M05 | Height | P1 height | React height | 2 clicks | Δz | `max(z)-min(z)` | Escape removes | camera change | lion | functional, measure | browser + unit | PASS |
| M06 | Angle | P1 angle | React angle | 3 clicks | vertex angle | acos, zero guard | Escape removes | switch | lion | functional, measure | browser + unit | PASS |
| M07 | Azimuth | P1 azimuth | React azimuth | 2 clicks | compass bearing | atan2; quadrants; zero → hidden | Escape removes | switch | lion | functional, measure | browser + unit | PASS |
| M08 | Clear measurements | P1 reset_tools | Measurements trash | click | all measurements/profiles/volumes removed | n/a | n/a | after profile | lion | functional, ui.spec | browser | PASS |
| M09 | Sphere volume | P1 volume sphere | none | n/a | engine class/unit test only | 4/3πabc | n/a | n/a | synthetic | measure unit | unit | UNSUPPORTED (no UI) |
| V01 | Box volume insertion | P1 volume | React Volume measurement | drag mouse/touch | box created with finite scale | `getVolume` abs extents | Escape removes pending | after measurement | lion | ui.spec, measure | browser + unit | PASS |
| V02 | Volume transform/position | P1 transform | box drag | drag | position/scale updated | identity rotation; world coords | n/a | clip volume | lion | ui.spec, gis-math | browser + unit | PASS |
| V03 | Clip box (volume) | P1 clip_volume | Clipping → Clip volume | drag | box clips | world matrix inverse | Escape/remove all | screen/polygon | lion | toolbar, functional | browser | PASS |
| V04 | Polygon clip | P1 clip-polygon | Clipping → Polygon clip | 3 clicks + right click | 3 real vertices initialized | NDC→camera ray; frozen view/proj | Escape/remove all | orbit | lion | functional (polygon) | browser | PASS |
| V05 | Screen clip | P1 clip-screen | Clipping → Screen clip | mouse drag | camera-aligned box, no camera move | world depth range; fov/aspect | Escape; zero-area ignored | resize/projection | lion, translated x=500000 | toolbar + functional | browser | PASS |
| V06 | Georeferenced clip | W/P1 | screen clip on translated cloud | drag + inside task | inside pixels retained, outside removed | `inverse * matrixWorld` | remove all | n/a | lion translated 500k | toolbar georef test | browser + unit derivation | PASS |
| V07 | Clip task none | P1 | button | click | no clipping | salt | n/a | screen clip | lion | toolbar | browser | PASS |
| V08 | Clip task highlight | P1 | button | click | highlighted inside | shader task | n/a | multiple boxes | lion | toolbar | browser | PASS |
| V09 | Clip task inside | P1 | button | click | outside pixels removed | visibility + shader | remove all | georef | lion | toolbar, functional | browser | PASS |
| V10 | Clip task outside | P1 | button | click | inside pixels removed | visibility + shader | remove all | georef | lion | toolbar, functional | browser | PASS |
| V11 | Clip method any/all | P1 | buttons | click | active task/method state | enum mapping | n/a | multiple boxes | lion | toolbar | browser | PASS |
| V12 | Remove all clips | P1 reset_tools | button | click | boxes+polygons/volumes cleared | signature invalidation | full recovery | after inside task | lion | toolbar, functional | browser | PASS |
| V13 | Clip save/load | P1 project | none/API | n/a | boxes load; clipTask/method and polygons not saved | serialization gap | n/a | project load | synthetic | source trace | read-only | FAIL (open) |
| P01 | Profile insertion | P1 profile | Measurements → Height profile | 2 clicks + right | profile with 2 points | XY length + Z | Escape/right removes incomplete | switch | lion | ui.spec, functional | browser | PASS |
| P02 | Profile width edit | P1 | none | n/a | API only | width/2 cut plane | n/a | project load | synthetic | source trace | read-only | UNSUPPORTED (editing) |
| P03 | Profile window/chart | P1 | Profile panel | open after insertion, wheel, Fit View | real canvas >300px, wheel changes scale, Fit stays responsive | mileage/elevation | close destroys | scene swap | lion | ui.spec, functional | browser | PASS |
| P04 | Profile fit button | P1 | Fit View | click | recomputes scale from projected box | min(width/size) | n/a | n/a | lion | source trace + functional | source | PASS (implemented; static) |
| P05 | Profile export | P1 | export menu | select format | DXF/CSV/LAS blobs | exporter unit tests | n/a | n/a | synthetic | exporters tests | unit | PASS |
| P06 | Direct API profile cancel | P1 | none | n/a | pending profile can remain for direct API consumers | n/a | React cleanup only | n/a | synthetic | source trace | read-only | FAIL (open, non-UI) |
| A01 | Annotation create | P1 annotation | Add annotation | click on cloud | annotation placed at hit, survives | world position | Escape/right removes | switch | lion | ui.spec, functional | browser | PASS |
| A02 | Annotation title/description edit | P1 | dblclick inline | dblclick/edit/blur | edit committed, empty fallback | n/a | Escape blur | n/a | lion | annotation-editing | unit | PASS |
| A03 | Annotation remove event/tree | P1 | inspector/API | click delete in inspector | node removed; `annotation_removed` emitted | n/a | n/a | layers tree | lion | source + functional | browser | PASS |
| A04 | Annotation visibility | P1 | scene tree eye | click | DOM/3D marker visibility follows | n/a | n/a | n/a | lion | source trace | source | PARTIAL (`showAnnotations` dead) |
| A05 | POV create | P1 camera | Camera → POV | click | cameraPosition/target captured; hasView true | camera world pose | Escape | after orbit | lion | functional POV | browser | PASS |
| A06 | POV restore | P1 | click annotation title | click | view returns to saved pose | tween target | n/a | n/a | lion | source + unit | source | PASS |
| N01 | Orbit | P1/W | Navigation → Orbit | drag/wheel | control active | yaw/pitch, radius clamp | switch | clip | lion | toolbar, functional | browser | PASS |
| N02 | Earth | P1/W | Navigation → Earth | drag | control active | terrain pivot | switch | clip | lion | toolbar | browser | PASS |
| N03 | Flight | P1/W | Flight | drag/keys | control active | lockElevation false | switch | clip | lion | toolbar | browser | PASS |
| N04 | Helicopter | P1/W | Helicopter | drag/keys | control active | lockElevation true | switch | clip | lion | toolbar | browser | PASS |
| N05 | Fit to screen | P1 | Fit | click | frames cloud | bbox radius | n/a | empty scene | lion, blank | functional no-cloud | browser | PASS |
| N06 | Six presets | P1 | left/right/front/back/top/bottom | click | yaw/pitch exact | direction formula | n/a | insertion | lion | toolbar | browser + script | PASS |
| N07 | Perspective/orthographic | P1 | buttons | click | mode 0/1, active highlight, ortho finite | camera mode + fov guard | n/a | HQ/paraboloid | lion | toolbar, functional | browser | PASS |
| N08 | Fly-to animation | P1 | dblclick | dblclick | view tween | projection | user input | n/a | lion | legacy source | source | PARTIAL (Earth tween not cancellable) |
| N09 | Cesium handoff | W | API | none in fixture | switching away destroys Cesium controls | Cesium camera sync | destroy/restore | presets | n/a | source only | blocked | BLOCKED (no Cesium runtime) |
| R01 | Point size/min/max | P1 | Property panel | slider | material uniforms change | shader clamp | n/a | EDL/HQ | lion | material unit | unit + source | PASS |
| R02 | Point budget | P1 | Settings | slider | visibility budget | node count | n/a | multiple clouds | lion | source/unit | source | PASS |
| R03 | Point shape | P1 | Property panel | select | material define changes | shader branch | n/a | HQ ignores shape | lion | material unit | unit + browser | PARTIAL (HQ forces circle) |
| R04 | Point sizing mode | P1 | Property panel | select | fixed/adaptive define | shader branch | n/a | attenuated unavailable | lion | material unit | unit | PASS |
| R05 | EDL | P1 | toolbar/settings | click | renderer swap + EDL | EDL pass | toggle back | HQ | lion | browser, source | browser | PASS |
| R06 | HQ splats | P1 | Settings | click | setQuality/dispose path | two-pass splat, ortho radius | toggle | ortho | lion | functional, settings-hq | browser + unit | PASS (ortho NaN/radius fixed) |
| R07 | Background | P1 | Settings | select | clear color/gradient/skybox | renderer path | n/a | n/a | lion | ui.spec | browser | PASS |
| R08 | RGB/RGBA | P1 | Display | click | attribute rgba | color attribute | n/a | missing color fallback | lion | toolbar | browser | PASS |
| R09 | Elevation | P1 | Display | click | gradient renders | z range | n/a | missing attrs | lion | toolbar, ui.spec | browser | PASS |
| R10 | Intensity | P1 | Display | disabled on lion | material path | intensity range | n/a | modern names | lion | toolbar disabled | browser | PASS (gated) |
| R11 | Classification | P1 | Display/panel | click/toggle | LUT visibility changes | class alpha | invert/all/none | missing attr | lion | ui.spec | browser | PASS (missing-attr cull still open) |
| R12 | Return number | P1 | Display | disabled on lion | legacy normalization fixed | return attribute | n/a | POC 1.x | synthetic | loader unit | unit | PASS (legacy names normalized) |
| R13 | Normals | P1 | Display | click | normal shader path | view-space normal | n/a | EPT drops normals | lion | toolbar | browser | PARTIAL (EPT/COPC unsupported) |
| R14 | GPS time | P1 | Property panel | select where present | gradient | gps-time attribute | n/a | LAS lacks data | synthetic | source | source | PARTIAL (LAS/LAZ absent) |
| R15 | Attribute filters | P1/W | Classification panel | input ranges | uniforms + shader cull | range clipping | reset | missing attr | lion | source | source | PARTIAL (missing defines) |
| R16 | Extra attribute shading | P1 | API/property | none | custom attribute renders | range lookup | n/a | getRange crash fixed | synthetic | material unit | unit | PASS |
| S01 | Scene tree/list | P1 | Layers drawer | click/eye | objects listed/toggled; scene swap re-subscribed | n/a | n/a | scene swap | lion | ui.spec, functional | browser | PASS |
| S02 | Object inspector | P1 | Layers selection | click | properties shown | n/a | delete button | n/a | lion | ui.spec | browser | PASS |
| S03 | Canvas object selection | P1 | none | none | no object registers select listener | n/a | n/a | transform tool | n/a | source trace | source | UNSUPPORTED |
| S04 | Transformation tool | P1 | none | none | handles unreachable | n/a | n/a | n/a | n/a | source trace | source | UNSUPPORTED |
| S05 | Delete key | P1 | key | press | no listener; selected-object delete button works | n/a | n/a | n/a | lion | functional | browser | FAIL (key unreachable) |
| S06 | Multiple clouds | P1 | scene tree/API | load/remove | profile aggregates, panel switches | n/a | cloud removal | profile | lion + formats | browser.spec | browser | PASS (controller removal partially fixed) |
| S07 | Scene switch | P1 | API | scene swap mid-insert | old/new scene detached; profile overlay synced | n/a | insertion | all tools | synthetic | ui.spec, source | browser + source | PASS |
| C01 | Project drop | P1 | drag file | real drop event | no ReferenceError | n/a | n/a | load | JSON5 | functional | browser | PASS |
| C02 | No-cloud controls | P1 | all toolbar | click each group | finite view, no errors | n/a | Escape | all tools | none | functional | browser | PASS |
| C03 | Rapid switching/resize/escape | P1 | toolbar | rapid clicks/drag/resize | no stale objects, orbit restored | n/a | all | all | lion | functional | browser | PASS |
| C04 | Viewer destroy/mount | P1 | React lifecycle | scene swap/destroy | canvas/listeners cleaned | n/a | n/a | all | lion | ui.spec | browser | PASS |
| C05 | Consumer tarball | package | npm pack install | Node + TS + Vite mount | exports/types/browser OK | n/a | n/a | React/vanilla | dist | consumer logs + screenshots | integration | PASS |

## Open status notes

- **V13** clip task/method and polygon clip volumes are not serialized.
- **P06** direct `ProfileTool` consumers get no automatic incomplete-profile
  cleanup; the React toolbar path cleans it.
- **A04** `viewer.setShowAnnotations(false)` is stored but not read by
  `updateAnnotations`.
- **R03** HQ forces CIRCLE and overrides opacity.
- **R11** a cloud without a classification attribute can still be wiped by
  hiding class 0 through the LUT.
- **R13/R14** EPT/COPC drop normals; LAS/LAZ declares but does not upload
  gps-time.
- **N09** live Cesium control handoff is source-audited only.
- **S03/S04/S05** canvas selection, transformation and the Delete key have no
  reachable user path; object deletion through the inspector works.
