# VisoraQ Processing Pipeline — Research Note

Status: design phase. No production code. Scope: self-hosted conversion of point-cloud uploads
(LAS/LAZ, E57, PLY, XYZ, COPC/EPT passthrough) into streamable formats (Potree 2.0, COPC), job
orchestration, sandboxing, dataset manifests, storage, converter adapters, provenance.

Assumptions: single Linux host (Docker/Podman available), one API process, one or more conversion
workers, no cloud-vendor dependency. Every external claim below that was not directly checked in
this repo is marked **unverified**.

---

## 0. Decision summary

| Area | Phase 0 (ship) | Defer until |
|---|---|---|
| Queue | SQLite (WAL) `jobs` table + lease/heartbeat + separate worker process | Multi-host fan-out → Postgres queue or Temporal |
| Execution | Rootless container per job, cgroup v2 limits, no network | Wasm/plugin isolation for in-process converters |
| Progress | Throttled DB row update (phase, pct, counters) | Push/SSE streaming, per-node detail |
| Cancellation | Cooperative flag + hard kill of container/pgid | — |
| Storage | Local FS, atomic rename publish | S3-compatible backend |
| Manifest | One immutable `manifest.json` per dataset, `schemaVersion: "1.0"` | Multi-file catalogs, signed manifests |
| Checksums | Streaming SHA-256 of source and of every output file, hash tree in manifest | Content-addressed asset store |
| Adapters | Out-of-process CLI adapters (JSON options in, events out) | In-process library adapters |

Why SQLite first: point-cloud conversions are minutes-to-hours, low-QPS, single-host. A queue
library adds a broker, a serializer, and a second failure domain for no benefit at this scale.
SQLite survives restarts, is inspectable with `sqlite3`, and a `BEGIN IMMEDIATE` claim loop is
enough. This is a deliberate ceiling; see §1.

---

## 1. Job orchestration

### 1.1 Options

| Option | Deps | Durable | Progress | Cancel | Retry/lease | Ops cost | Lock-in | Verdict |
|---|---|---|---|---|---|---|---|---|
| SQLite + worker | none (stdlib) | yes (WAL) | DB row | flag + kill | lease/heartbeat | lowest | none | **Phase 0** |
| Celery + Redis/RabbitMQ | broker | broker-dependent | custom backend | revoke (best-effort) | acks_late, visibility timeout | medium | low | overkill now |
| RQ | Redis | yes | job meta | `stop_job` (cooperative) | requeue | medium | low | Redis dependency |
| Arq | Redis | yes | job result only | cancellation support exists | retries | medium | low | maintenance-only upstream (verified: `python-arq/arq` issue #510, 0.28.0 released 2026-04) |
| BullMQ | Redis or Postgres | yes | job progress | remove/abort token | retries/backoff/stalls | medium | low | MIT (verified); good if Node-only |
| Temporal | server + DB | yes, event-sourced | via activities | workflow cancel | built-in, replay | high | low (MIT server, verified) | only for multi-step DAGs |
| K8s Jobs | cluster | pod status | via status/logs | delete pod | Job backoffLimit | high | medium | no k8s requirement here |
| Celery beat/plain cron | — | no | — | — | — | lowest | none | not a queue |

Notes:
- Redis visibility-timeout queues can double-run a job after a worker pause; every converter must
  therefore be idempotent regardless of queue choice.
- Temporal's value is durable multi-step workflows (convert → validate → tile → publish). Our
  pipeline is short and linear; a `state` column covers it.
- Arq/Celery/BullMQ licensing is permissive, but none removes the need for our own sandbox and
  artifact lifecycle. **No queue library is a security boundary.**

### 1.2 Minimal viable job model

Required fields (SQLite `jobs`):

```
id TEXT PK            -- UUIDv7/ULID, also the idempotency key
kind TEXT             -- 'convert'
state TEXT            -- queued|leased|running|succeeded|failed|canceled
priority INTEGER
input_path TEXT       -- upload staging path, immutable
input_sha256 TEXT     -- written at enqueue after streamed hash
options_json TEXT     -- validated adapter options
converter TEXT, converter_version TEXT
attempt INTEGER, max_attempts INTEGER DEFAULT 2
lease_owner TEXT, lease_expires_at INTEGER
progress REAL, phase TEXT, progress_json TEXT
cancel_requested INTEGER DEFAULT 0
output_path TEXT      -- final dataset dir, set on publish
error_code TEXT, error_message TEXT
created_at, started_at, finished_at INTEGER
```

Claim loop: `BEGIN IMMEDIATE; UPDATE jobs SET state='leased', lease_owner=?, lease_expires_at=?`
`WHERE id=(SELECT id FROM jobs WHERE state='queued' OR (state='running' AND lease_expires_at<?)`
`ORDER BY priority DESC, created_at LIMIT 1) RETURNING *; COMMIT`. Fencing: every progress/complete
update includes `AND lease_owner=? AND state IN ('leased','running')`; a worker that lost its lease
cannot publish. Heartbeat every 5 s, lease TTL 30 s.

Idempotency: `jobs.id` is the idempotency key for uploads; conversion retries write to a new
`work/<job>/<attempt>/` dir and only the final atomic publish is visible. A retry of a succeeded job
returns the existing manifest.

Cancellation: API sets `cancel_requested=1`; worker polls every 2 s and (a) signals the adapter via
its event channel, (b) after a 10 s grace sends `SIGTERM` to the container, (c) after 10 s more
`SIGKILL` to the whole process group/container. Conversion subprocesses must be started with
`start_new_session=True`/`setsid` so the group is killable. Never rely on cooperative cancel alone.

Progress: monotonic `pct` 0–100 plus `phase` (`reading`, `converting`, `writing`, `validating`,
`publishing`) and counters (`points_read`, `points_written`, `nodes_written`, `bytes_in/out`).
Throttle writes to ≥1 s and ≥1 % change; this is display data, not audit data. Do not compute ETA
from early samples (I/O-dominated start); show phase + counters instead.

Retry policy: retry only classified transient errors (exit 137/OOM, disk-full, lock timeout); never
retry `INVALID_INPUT`, `UNSUPPORTED_OPTION`, `OUTPUT_VALIDATION_FAILED`. `max_attempts=2` (one
retry). Backoff 30 s. Attempt 1 and 2 must not share scratch dirs.

Concurrency and limits: worker-level semaphore, default 1 heavy job per worker process; allow
`VISORAQ_MAX_JOBS` but compute a capacity unit per adapter (`cpu_slots`, `ram_mb`, `disk_mb`) and
admit only if free capacity suffices. Never derive concurrency from `nproc`: LAZ decompression and
PotreeConverter are both CPU- and page-cache-heavy; two jobs on 8 vCPU can double runtime and risk
OOM.

Temp cleanup: each job owns `work/<job-id>/`; on startup and hourly, remove work dirs older than
2× max runtime with no live lease, plus orphaned partial outputs (`*.tmp`, `*.part`). Upload staging
files are deleted after successful publish only after `input_sha256` is recorded in the manifest or
audit log.

Output validation (before publish): manifest parses against schema; every referenced asset exists;
point count > 0 and equals manifest; bounds finite and non-degenerate; CRS parse; node files
non-empty; SHA-256 computation succeeded; optional sample-load in headless core. A failed validation
leaves the dataset unpublished and the job failed with `OUTPUT_VALIDATION_FAILED`.

What can be deferred: Redis/broker, multi-host scheduling, priorities beyond a column, rate limiting
per user, webhooks, DAG composition, distributed tracing. Add them when a second host or a second
pipeline stage exists.

---

## 2. Resource isolation and sandboxing

Threat model: attacker controls uploaded bytes and archive structure, not the host. Conversion tools
(PotreeConverter, laspy/PDAL, untrusted third-party CLIs) are native parsers and must be treated as
untrusted code paths.

### 2.1 Controls

| Control | Phase 0 implementation | Notes |
|---|---|---|
| Container | rootless Podman/Docker, digest-pinned image | one image per converter family; no `latest` |
| User | non-root, `--user 1000:1000`, `no-new-privileges` | |
| Root FS | `--read-only`, only scratch dir writable | converter binaries and deps in image |
| Network | `--network none` | no telemetry, no license callbacks; document exceptions |
| Capabilities | drop all (`--cap-drop ALL`) | no `SYS_ADMIN`, no `NET_RAW` |
| Seccomp | runtime default profile; deny `mount`, `ptrace`, `bpf`, `keyctl`, `unshare` | custom allowlist only if a tool breaks **unverified** which tools need extras |
| cgroups v2 | `memory.max`, `memory.swap.max`, `pids.max`, `cpu.max`, `io.max` | enforce per job, not per worker |
| Time | wall-clock timeout (adapter-declared, hard cap), CPU-time timeout | kill process group |
| Scratch | `work/<job>/` bind mount, `nodev,nosuid,noexec` where possible | outputs written there, then published |
| File size | `RLIMIT_FSIZE` and pre-flight byte cap | protects disk; also cgroup `io.max` |
| Disk quota | per-dataset directory quota / pre-flight free-space check ≥ 3× input | output can exceed input (Potree nodes, attributes) |
| Point cap | pre-flight point count from header, refuse above cap | header can lie; enforce while reading too |
| argv | `execve`-style array only, never `shell=True`/`sh -c` | paths passed as separate args; `--` before paths |
| Paths | canonicalize (`realpath`) and require prefix `work/<job>/` | reject `..`, absolute user paths, symlinks |
| Archives | extract only with limits; refuse symlinks/hardlinks/device files; refuse entries escaping root | see below |
| Output | validate manifest + files after the container exits, on host | container output is untrusted |

Archive extraction rules: single archive level (no nested archives by default), max entries 10 000,
max uncompressed total 2× the declared limit, max compression ratio 100:1, max path length 255,
reject absolute paths and any entry whose canonical path is outside the extraction root, reject
symlinks. A zip bomb then costs bounded CPU/disk, not the host.

### 2.2 Recommended defaults

| Limit | Default | Rationale |
|---|---|---|
| Upload size | 2 GiB | LAZ of ~10⁹ points is well under this; raise per-deployment |
| Uncompressed extracted size | 8 GiB | avoids compression-ratio bombs |
| Point count | 500 M | PotreeConverter/COPC practical ceiling on a single node **unverified**; measure |
| Wall time per conversion | 2 h | hard kill; adapter may request less, never more |
| Memory | 8 GiB (`memory.max`), swap 0 | OOM becomes a clean exit 137 |
| PIDs | 256 | blocks fork bombs |
| CPU | `cpu.max` = 4 cores (or host cores − 1) | keep API responsive |
| Open files | 1024 | |
| Concurrent heavy jobs | 1 per worker host | |
| Scratch retention | delete on success; failed kept 24 h | debugging vs disk |
| Peak scratch | 3× max(input, output) free-space pre-check | |

Unverified: exact memory needs of PotreeConverter 2.x on large LAZ, and whether E57/PDAL pipelines
need seccomp exceptions. Measure on the reference host before locking defaults.

---

## 3. Unified dataset manifest

One manifest per dataset, written last during publish, immutable after publish. It is the only input
the unified layer manager needs; adapters and storage never expose their own metadata formats.

### 3.1 Shape

```json
{
  "schemaVersion": "1.0",
  "id": "01J9Z6Q2Y8W3R5T7K9M1N3P5Q7",
  "createdAt": "2026-12-15T10:20:30Z",
  "format": "potree2",
  "source": {
    "format": "las",
    "uri": "uploads/01J9Z6Q2Y8W3R5T7K9M1N3P5Q7/source.laz",
    "bytes": 184320144,
    "sha256": "9f2c…"
  },
  "crs": {
    "source": "EPSG:25832",
    "output": "EPSG:4978",
    "verticalDatum": "DHHN2016",
    "verticalUnit": "m",
    "transform": "proj4:+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs"
  },
  "bounds": {
    "crs": "EPSG:4978",
    "min": [412345.12, 5432109.87, 112.4],
    "max": [412987.65, 5432890.11, 348.9]
  },
  "quantization": {
    "offset": [412345.12, 5432109.87, 112.4],
    "scale": [0.001, 0.001, 0.001],
    "unit": "m"
  },
  "pointCount": 48213477,
  "attributes": [
    { "name": "position", "type": "int32", "components": 3, "scale": "quantization" },
    { "name": "intensity", "type": "uint16" },
    { "name": "classification", "type": "uint8" },
    { "name": "gpsTime", "type": "float64" }
  ],
  "resolution": 0.012,
  "lod": {
    "scheme": "octree",
    "levels": 14,
    "nodeType": "potree2",
    "hierarchy": "hierarchy.bin",
    "pointBudgetRecommended": 4000000
  },
  "assets": [
    { "path": "metadata.json", "type": "metadata", "bytes": 1531, "sha256": "…" },
    { "path": "hierarchy.bin", "type": "hierarchy", "bytes": 1048576, "sha256": "…" },
    { "path": "octree.bin", "type": "points", "bytes": 723468288, "sha256": "…" }
  ],
  "converter": {
    "name": "potreeconverter",
    "version": "2.1.0",
    "image": "visoraq/potreeconverter@sha256:…",
    "parameters": { "spacing": 0.012, "attributes": ["intensity", "classification"], "scale": 0.001 }
  },
  "validation": {
    "ok": true,
    "checkedAt": "2026-12-15T10:32:11Z",
    "checks": ["manifest-schema", "asset-exists", "sha256", "point-count", "bounds", "crs", "sample-load"],
    "warnings": ["gpsTime attribute has zero variance"]
  },
  "provenance": {
    "jobId": "01J9Z6Q2Y8W3R5T7K9M1N3P5Q7",
    "sourceSha256": "9f2c…",
    "convertedAt": "2026-12-15T10:31:58Z",
    "attribution": "© 2026 Example Survey GmbH",
    "license": "CC-BY-4.0",
    "pipeline": ["las→potree2"]
  },
  "storage": {
    "base": "datasets/01J9Z6Q2Y8W3R5T7K9M1N3P5Q7/",
    "mode": "relative"
  }
}
```

Rules:
- `schemaVersion` is `MAJOR.MINOR`. Additive optional fields bump MINOR; readers must ignore unknown
  fields and preserve them if rewriting. Breaking changes bump MAJOR and require a migration function.
- Field names that are unit-bearing say so (`verticalUnit`), and all lengths are metres.
- `bounds`/`quantization` are in output CRS. Keep `crs.source` for audit even after reprojection.
- `attributes` describes the physical storage layout, not the viewer's semantic mapping. A separate
  `attributeSemantics` map can be added later (MINOR).
- Every asset URI is relative to `storage.base`; no absolute host paths, no credentials.
- `pointCount` is exact for the published representation; `source.pointCount` may be added later.
- `validation.ok=false` manifests must never be registered.

### 3.2 Checksums

- Stream SHA-256 while copying/reading; never `readFile` a multi-GB input.
- Source: hash at upload completion while streaming to staging (single pass), store in job + manifest.
- Output: hash each file as the converter writes it, or in one pass immediately after conversion,
  before publish. Store per-asset digests. A dataset digest = SHA-256 of a canonical sorted
  `path\0sha256\n` list (a simple hash tree), not of a tar.
- Verify source hash at job start (cheap relative to conversion) to detect staging corruption.
- Verify output hashes during validation and again when registering. Re-hash on read is not
  necessary for local FS; for S3, trust TLS + ETag only if ETag is a plain MD5 (multipart ETags are
  not content digests **unverified** per-backend).
- Content addressing (assets stored by digest) is deferred; the manifest is already digest-bearing.

---

## 4. Storage backends

| Backend | Use | Asset addressing | Publish | Notes |
|---|---|---|---|---|
| Local FS | default self-hosted | relative paths | `work → datasets/<id>` rename, manifest last | same filesystem required for atomic rename |
| HTTP static | read-only serving/CDN | relative or base-URL-joined | upload dir then rename/sync | no auth; immutable caching per dataset id |
| S3-compatible (MinIO, Ceph, Garage) | scale/HA | manifest-relative keys | upload to `tmp/<job>/`, then copy/rename, manifest last | use presigned URLs for private buckets, short TTL; never put signatures in manifest |
| NFS | shared work dir | relative | rename may not be atomic across clients **unverified** | avoid for publish; use for read-only datasets |

Publish sequence (local):
1. convert into `work/<job>/out/`.
2. validate; compute hashes.
3. write `manifest.json` inside `out/` (last file).
4. `fsync` files + dirs.
5. `rename(work/<job>/out, datasets/<id>)` — fails if target exists, which is the idempotency guard.
6. append to registry (a `datasets/index.json` or SQLite row) in the same transaction as the job
   success.

Layer manager integration: discovery is a manifest file at a known key (`manifest.json`, or
`<id>/manifest.json`); registration validates schema and hashes, then inserts an index entry
`{id, format, bounds, crs, pointCount, manifestUrl, createdAt}`. The manager never needs converter
knowledge. Signed URL generation happens at read time from the index entry, not from stored state.
Content addressing, dedup of shared ancestors, and multi-file catalogs are deferred.

---

## 5. Converter adapter interface

Adapters are out-of-process executables (any language) in a pinned container. Host↔adapter protocol:
argv + JSON on stdin, newline-delimited JSON events on stdout, logs on stderr. This keeps the
interface language-neutral and survives crashes without taking down the worker.

### 5.1 TypeScript-neutral shape

```ts
type JsonSchema = Record<string, unknown>; // draft 2020-12

interface ConverterCapabilities {
  name: string;                    // stable id, e.g. "potreeconverter"
  version: string;                 // semver of the tool, not the adapter
  inputFormats: string[];          // ["las","laz","ply","e57"]
  outputFormats: string[];         // ["potree2"]
  optionsSchema: JsonSchema;       // validated on enqueue and again in adapter
  resourceHints: {                 // used for admission, not enforcement
    cpuSlots: number;
    ramMb: number;
    scratchFactor: number;         // peak scratch ≈ factor × max(input, output)
    maxPoints?: number;
    maxInputBytes?: number;
  };
  deterministic: boolean;          // see §6
}

interface ConversionRequest {
  jobId: string;
  input: { path: string; format: string; sha256: string; bytes: number };
  outputDir: string;               // inside container-visible scratch
  options: Record<string, unknown>; // must satisfy optionsSchema
  limits: { wallMs: number; cpuMs: number; memoryMb: number };
  crs?: { source?: string; target?: string };
  seed?: number;                   // adapters that support deterministic sampling
}

type ConversionEvent =
  | { type: "progress"; phase: string; pct: number; pointsRead?: number; pointsWritten?: number; bytesOut?: number }
  | { type: "log"; level: "debug"|"info"|"warn"|"error"; message: string }
  | { type: "warning"; code: string; message: string }
  | { type: "result"; outputDir: string; manifestPath: string }
  | { type: "error"; code: ErrorCode; message: string; retryable: boolean; details?: unknown };

type ErrorCode =
  | "INVALID_INPUT" | "UNSUPPORTED_FORMAT" | "UNSUPPORTED_OPTION"
  | "CRS_ERROR" | "RESOURCE_EXHAUSTED" | "CANCELED"
  | "OUTPUT_INVALID" | "INTERNAL";

interface ConverterAdapter {
  capabilities(): Promise<ConverterCapabilities>;
  validateRequest(req: ConversionRequest): Promise<{ ok: true } | { ok: false; errors: string[] }>;
  // Validates produced artifacts against the manifest schema and returns the manifest draft.
  validateOutput(outputDir: string): Promise<{ ok: boolean; warnings: string[]; manifest?: unknown }>;
  // Long-running; the worker sends SIGTERM and expects exit within the grace period.
  run(req: ConversionRequest, onEvent: (e: ConversionEvent) => void): Promise<void>;
}
```

Python equivalent: same JSON keys, `run(req, emit)`; use `subprocess.run(argv_list, ...)`, never
`shell=True`. Progress percentages are adapter-declared monotonic; the worker clamps to `[0,100]`
and ignores regressions.

Ordering rules for pipeline composition: capabilities are matched by `inputFormat → outputFormat`;
an adapter may declare `passthrough` (COPC/EPT uploads) where output is a manifest + source asset
reuse, but the manifest must still be generated and validated. Composition (A→B→C) is deferred;
Phase 0 is one conversion step, dispatched by the API after option validation.

Adapter contract invariants:
- Writes only under `outputDir`; creates no files elsewhere.
- Emits `result` only after all artifacts are complete; the worker then validates and publishes.
- Any nonzero exit without a structured error maps to `INTERNAL`; no parsing of human text.
- Version detection: image digest is authoritative; `version` is informational. A probe
  (`--version`/`capabilities()`) is recorded in the audit log at worker start.
- Resource levers: adapter declares `resourceHints`; the worker maps them to cgroup limits and
  passes `limits` so the adapter can choose thread counts (`--threads`, `OMP_NUM_THREADS`).
- Cancellation: adapter receives SIGTERM, flushes partial logs, exits 143; the worker treats partial
  output as garbage.

---

## 6. Provenance and reproducibility

Record per conversion, append-only (job row + manifest + audit log):
- source URI + size + SHA-256;
- converter name, upstream version, adapter version, container image **digest**;
- full validated options (`options_json`), plus argv actually executed (secrets redacted);
- host facts: cgroup limits, CPU count, page size, OS image; worker version;
- environment that affects output: thread count, locale (`LC_ALL=C`), toolchain versions;
- start/finish timestamps, exit code, warnings;
- output asset digests and dataset digest.

Reproducibility caveats:
- PotreeConverter/LAZ pipelines are **not bit-reproducible** by default: multithreaded reductions,
  floating-point order, and library versions change node contents. Pin image digest + options + thread
  count to make reruns *practically* comparable; verify by digest equality and fall back to point-count/
  bounds tolerance. Mark `deterministic: false` unless measured otherwise.
- Timestamps inside outputs (if any) must be zeroed or ignored by the digest strategy; digest the
  canonical file set, not archive metadata.
- Auditing later: given a manifest id, fetch source hash, image digest, options, and adapter version;
  rebuild the container by digest and rerun with the same argv. If the image is gone, the manifest is
  still self-describing enough to explain what was produced and from which input.
- License/attribution: `provenance.attribution` and `license` are copied from upload metadata, never
  inferred from the file.

---

## 7. Recommended defaults (consolidated)

| Setting | Default |
|---|---|
| Queue | SQLite WAL, `busy_timeout=5000`, claim via `BEGIN IMMEDIATE` |
| Lease / heartbeat | 30 s / 5 s |
| Retries | 1 retry, transient only; backoff 30 s |
| Job wall timeout | 2 h |
| Concurrent heavy jobs | 1 per worker host |
| Memory / swap | 8 GiB / 0 |
| CPU | `cpu.max` = 4 cores |
| PIDs / open files | 256 / 1024 |
| Upload cap | 2 GiB |
| Extracted cap | 8 GiB, 10 000 entries, 100:1 ratio, no nested archives, no symlinks |
| Point cap | 500 M (measure before fixing) |
| Free space pre-check | 3× max(input, expected output) |
| Scratch | per job; delete on success; keep failed 24 h |
| Unknown manifests | reject MAJOR mismatch; ignore unknown MINOR fields |
| Checksum | streaming SHA-256 for source and every asset; dataset digest over sorted path+hash list |
| Publish | fsync, rename, manifest last; never overwrite an existing dataset id |
| Network in converter | disabled |
| Logger | structured JSON to stderr, capped (e.g. 8 MiB/job) with truncation marker |

## 8. Open questions / unverified

- Actual peak RAM/scratch of PotreeConverter 2.1 and PDAL/E57 on 10⁸–10⁹ points on the reference
  host; defaults above must be measured.
- Whether any target converter needs seccomp capabilities beyond the runtime default.
- S3 ETag semantics for multipart uploads per backend (MinIO/Ceph/Garage) — do not rely on ETag as a
  digest.
- Cross-filesystem rename atomicity on NFS; avoid publishing over NFS.
- Whether a future in-process (Wasm) adapter can meet the same isolation bar; currently assumed no.
