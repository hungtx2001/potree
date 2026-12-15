# 21 — Data Conversion & Processing Architecture

Status: design only. No converter, backend service, or production code is implemented by this
document. Product working name: **VisoraQ**.

Document mapping for this work order: `TARGET-ARCHITECTURE` → `ARCHITECTURE.md`,
`PACKAGE-AND-PUBLIC-API` → `PACKAGE-STRATEGY.md`, `IMPLEMENTATION-ROADMAP` →
`IMPLEMENTATION-ROADMAP.md`. The numbered set (`21`–`30`) is new; `LICENSE-AUDIT.md` is updated
with the WebODM/AGPL provenance note.

## 1. Why this is a pillar

VisoraQ must not be limited to displaying datasets that an external tool already converted.
Data Conversion & Processing is a first-class pillar with its own contracts, packages, jobs,
storage and validation, at the same level as:

| Pillar | Responsibility | Boundary |
|---|---|---|
| Point Cloud Engine | octree/LOD, streaming, rendering, attributes | consumes optimized datasets |
| Geospatial Core | CRS/PROJ, vertical datum, offsets, camera sync | shared by all pillars |
| Map Adapter | Cesium/2D maps, terrain/imagery/vector layers | consumes tiles + manifests |
| GIS Analytics | measurement, volume, profile, classification analytics | consumes point data |
| **Data Conversion & Processing** | raw → validated → optimized streaming datasets | produces datasets + manifests |

The pillar owns the **path from raw input to a registered layer**, including provenance. It
does not own rendering.

## 2. Pipeline (control plane / data plane / execution plane)

```
 upload / URL / object store
            │
            ▼
   ┌─────────────────┐   validate input (magic bytes, schema, CRS presence, size)
   │ Ingestion       │   reject or quarantine; never guess CRS
   └────────┬────────┘
            ▼
   ┌─────────────────┐   normalize to a canonical intermediate (LAS/LAZ, GeoTIFF, OGR,
   │ Normalization   │   glTF) — CRS-aware, attribute-preserving
   └────────┬────────┘
            ▼
   ┌─────────────────┐   converter adapter (PDAL / GDAL / PotreeConverter / CTB / …)
   │ Optimize        │   tiling, LOD, compression, indexing, reprojection if requested
   └────────┬────────┘
            ▼
   ┌─────────────────┐   output validation (counts, bounds, CRS, attributes, checksums)
   │ Validate        │
   └────────┬────────┘
            ▼
   ┌─────────────────┐   DatasetManifest v1 + checksums + provenance
   │ Publish         │   local FS / HTTP / S3-compatible / self-hosted
   └────────┬────────┘
            ▼
   Unified Layer Manager → Viewer SDK / Map Adapter / Analytics
```

Planes:
- **Control plane**: API, job records, manifests, validation results, layer registry.
- **Data plane**: source data, intermediates, outputs, object storage, HTTP static hosting.
- **Execution plane**: browser/WASM workers, local CLI, self-hosted service containers.

## 3. Principles

1. **Reuse converters.** PDAL, GDAL/OGR, PotreeConverter, CTB and equivalent tools already
   solve the hard formats. VisoraQ builds adapters, validation, orchestration and manifests —
   not a new LAS/LAZ or GeoTIFF implementation.
2. **Never guess CRS.** Missing or contradictory CRS blocks publication; the job fails with a
   machine-readable reason. No "assume EPSG:4326".
3. **No silent data change.** Downsampling, classification, filtering and reprojection are
   explicit options recorded in the manifest. A conversion that drops attributes must say so in
   its validation result.
4. **Out-of-core by default.** Streaming/out-of-core for anything above browser limits; never
   require the whole dataset in RAM. Check the specific writer: PDAL `writers.copc` and
   py3dtiles buffer before writing, so very large jobs use streamable tools (Untwine/Entwine)
   and bounded resource limits.
5. **License boundary is architectural.** GPL/AGPL/LGPL tools are never linked into the BSD-2
   viewer/SDK; they run as separate processes or containers, or are replaced. See
   `30-CONVERTER-LICENSE-AUDIT.md`.
6. **One manifest, no manual metadata.** Every output is registered through a validated
   manifest; users never hand-edit metadata after conversion.

## 4. Execution environments

| Environment | Use for | Formats / limits |
|---|---|---|
| Browser + Worker + WASM | small previews, format sniffing, attribute inspection, quick reprojection of small vectors | ≤ ~50–100 M points depending on device; no octree/COPC/EPT generation; no terrain/raster tiling |
| Local CLI / desktop | full point cloud conversion, raster/terrain tiling, batch, offline/air-gapped | native stack (PDAL/GDAL/CTB); dataset size bounded by disk/RAM |
| Self-hosted backend / Docker | API jobs, multi-tenant, GB-scale datasets, queueing, retries, resource limits | same tools as CLI in a controlled container; S3-compatible output |

The CLI and service share the same adapter registry and manifest writer. Browser and backend
share format sniffing and validation rules (a small WASM/TS subset), not heavy converters.

## 5. Package boundaries

```
@visoraq/potree        open SDK (BSD-2): engine + viewer, reads optimized formats only
@visoraq/convert       conversion orchestration + adapters (Node, separate package)
@visoraq/convert-cli   CLI wrapper (local, batch)
@visoraq/convert-svc   self-hosted service (Docker image) + job API
@visoraq/pro           licensed viewer features (unchanged)
@visoraq/enterprise    on-prem deployment, SSO/audit, custom adapters
```

Rules:
- The open SDK has **no converter dependency and no Node requirement**.
- `@visoraq/convert` may invoke external binaries; it must not import `three` or the viewer.
- Adapters are registered through a capability interface (`23-CONVERTER-RESEARCH.md`,
  `27-PROCESSING-JOB-ARCHITECTURE.md`); swapping PDAL for another tool must not change the
  public job/manifest API.
- Native converter distribution (binaries, WASM, Docker layers) has its own license review.

## 6. Data contracts

1. **Format Capability** — declared by an adapter: inputs, outputs, options, streaming support,
   attribute preservation, license/integration class.
2. **Conversion Request / JobSpec** — source URI, target format, CRS policy (`preserve` |
   `reproject` with target), options, resource limits, callback.
3. **Dataset Manifest v1** — the only handoff to the Layer Manager; see
   `28-DATASET-MANIFEST.md`.
4. **Validation Report** — counts, bounds, CRS, attribute checks, precision, checksums; a job
   cannot be `published` without it.

## 7. Non-goals (this phase)

- Editing point clouds in the browser at production scale.
- Reimplementing PotreeConverter/PDAL/GDAL.
- Automatic CRS inference from coordinates.
- Lossless claims across formats that cannot represent the source (see matrix loss classes).
- Cloud-vendor lock-in: S3-compatible and local storage are first-class.

## 8. Performance & benchmark plan

Do not claim conversion performance before measuring on the reference host. Required metrics:

| Metric | How |
|---|---|
| Throughput | points/s and MB/s for LAS/LAZ→COPC and →Potree, on small/medium/large fixtures |
| Peak RAM | cgroup `memory.peak` per job; report input size ratio |
| CPU utilization | cgroup CPU time / wall time |
| Disk | scratch peak and output size; compression ratio |
| Streaming quality | time-to-first-visible-point and FPS for the converted output in the viewer (the output matters as much as conversion speed) |
| Accuracy | control-point residuals and attribute preservation from `29-...` |
| Stability | 24 h soak with repeated jobs; no orphaned containers, temp dirs, or leaked FDs |

Fixture tiers: small (< 5 M points, < 1 GB), medium (50–100 M points), large (≥ 500 M points or
multi-TB raster/terrain). Record hardware, container limits, tool versions, and thread counts.
Separate software-WebGL numbers from physical-GPU numbers; never claim GPU acceptance from a VPS.

## 9. Commercial strategy (proposal, not a decision)

Per the work order, pricing is **not** fixed until provenance and commercial-value analysis are
complete. Candidate product surfaces:

| Surface | Candidate model | Notes |
|---|---|---|
| Local converter CLI | free/community or paid Pro | drives adoption; must run offline |
| Self-hosted conversion service | Pro/Enterprise license | operational value (queue, sandbox, S3, retries) |
| Backend conversion API (hosted) | usage-based | requires hosting/ops and a data-processing agreement |
| Batch processing | Pro add-on | job templates, scheduling, reporting |
| Advanced processing (classification, DSM/DTM, registration) | Pro module | analytical value, model/version provenance required |
| Enterprise deployment | Enterprise | on-prem, SSO/audit, custom adapters, LTS |

Open questions to settle before pricing: who owns uploaded data, retention/deletion policy,
attribution enforcement, and whether conversion is sold as software or as a service.

## 10. Acceptance for this pillar (definition of done for later phases)

- Every raw format in `22-FORMAT-COMPATIBILITY-MATRIX.md` has a declared status and a tested
  path or an explicit unsupported reason.
- One canonical manifest, validated and consumable by the Layer Manager without edits.
- Coordinate correctness proven with control points and round-trips (`29-CONVERSION-CORRECTNESS.md`).
- Converter licenses audited per integration mode (`30-CONVERTER-LICENSE-AUDIT.md`).
- Local CLI and self-hosted job API work without VisoraQ cloud.
