# 27 — Processing & Job Architecture

This document turns the pipeline into executable contracts: jobs, adapters, resource limits,
security, and the boundary between conversion, optimization and analysis.

## 1. Environments

| Environment | Executes | Not allowed |
|---|---|---|
| Browser/Worker/WASM | format sniffing, small previews, attribute inspection, small vector reprojection | octree/COPC/EPT generation, terrain/raster tiling, datasets > browser memory |
| Local CLI | all converters, batch, air-gapped | none (subject to license of the tools it invokes) |
| Self-hosted service | same as CLI, queued jobs, multi-tenant, object storage | unbounded uploads; jobs are sandboxed |

The CLI and service use the same adapter protocol and manifest writer. The viewer never imports
conversion code.

## 2. Adapter protocol

Adapters are out-of-process (any language) inside a pinned container (or direct CLI). The host
speaks argv + JSON on stdin, reads newline-delimited JSON events on stdout, logs on stderr.

```ts
interface ConverterCapabilities {
  name: string;                 // "pdal" | "gdal" | "potreeconverter" | ...
  version: string;              // tool version, informational
  inputFormats: string[];
  outputFormats: string[];
  optionsSchema: JsonSchema;    // validated at enqueue and in the adapter
  resourceHints: { cpuSlots: number; ramMb: number; scratchFactor: number;
                   maxPoints?: number; maxInputBytes?: number };
  deterministic: boolean;       // false unless measured
}

interface ConversionRequest {
  jobId: string;
  input: { path: string; format: string; sha256: string; bytes: number };
  outputDir: string;
  options: Record<string, unknown>;
  crs?: { source?: string; target?: string; vertical?: string };
  limits: { wallMs: number; cpuMs: number; memoryMb: number };
}

type ConversionEvent =
  | { type: 'progress'; phase: string; pct: number; pointsRead?: number; pointsWritten?: number }
  | { type: 'log'; level: 'debug'|'info'|'warn'|'error'; message: string }
  | { type: 'warning'; code: string; message: string }
  | { type: 'result'; outputDir: string; manifestPath: string }
  | { type: 'error'; code: ErrorCode; message: string; retryable: boolean };

interface ConverterAdapter {
  capabilities(): Promise<ConverterCapabilities>;
  validateRequest(req: ConversionRequest): Promise<{ ok: boolean; errors?: string[] }>;
  run(req: ConversionRequest, emit: (e: ConversionEvent) => void): Promise<void>;
  validateOutput(dir: string): Promise<{ ok: boolean; warnings: string[]; manifest?: unknown }>;
}
```

Invariants:
- adapter writes only under `outputDir`;
- emits `result` only when artifacts are complete;
- nonzero exit without a structured `error` maps to `INTERNAL`;
- no shell strings; argv arrays only;
- no network in converter containers;
- version/digest recorded in the manifest and audit log.

## 3. Jobs

States: `queued → leased → running → succeeded | failed | canceled`.

Minimal job record (SQLite WAL first; Postgres when multi-host):

| Field | Purpose |
|---|---|
| `id` | ULID/UUIDv7; idempotency key |
| `kind` | `convert` \| `optimize` \| `analyze` |
| `state` | as above |
| `priority` | admission ordering |
| `input_path`, `input_sha256`, `input_bytes` | immutable staging |
| `options_json` | validated adapter options |
| `converter`, `converter_version` | provenance |
| `attempt`, `max_attempts` | retry control |
| `lease_owner`, `lease_expires_at` | fencing |
| `phase`, `progress`, `progress_json` | monotonic display data |
| `cancel_requested` | cooperative flag |
| `output_path`, `error_code`, `error_message` | result |
| timestamps | audit |

Rules:
- Claim with `BEGIN IMMEDIATE` + `RETURNING`; heartbeat 5 s, lease 30 s; a worker that lost its
  lease cannot publish.
- Retry only classified transient errors (OOM/137, disk full, lock timeout); never invalid input
  or validation failure. One retry, 30 s backoff, separate scratch per attempt.
- Cancellation: flag → adapter signal → SIGTERM after 10 s → SIGKILL process group after 10 s.
  Start converters with `setsid`/`start_new_session` so the group is killable.
- Idempotency: re-submitting a `job.id` returns the existing manifest; publish uses
  `rename()` to a non-existing dataset id, which fails on retry.
- Progress is throttled (≥1 s and ≥1 %); never derive ETA from early I/O-dominated samples.

## 4. Resource and security defaults

| Control | Default |
|---|---|
| Container | rootless, digest-pinned, `--read-only`, `no-new-privileges`, `--cap-drop ALL` |
| Network | `--network none` |
| Seccomp | runtime default; deny mount/ptrace/bpf/keyctl/unshare |
| Memory / swap | 8 GiB / 0 |
| CPU | 4 cores (`cpu.max`), 1 heavy job per host |
| PIDs / files | 256 / 1024 |
| Wall time | 2 h hard cap (adapter may request less) |
| Upload | 2 GiB; extracted 8 GiB; 10 000 entries; 100:1 ratio; no nested archives; no symlinks |
| Points | 500 M cap (measure before fixing) |
| Disk pre-check | 3× max(input, expected output) |
| Scratch | per job; delete on success; keep failed 24 h |
| Publish | fsync, rename, manifest last, never overwrite |

Archive rules: single level, reject absolute paths, `..`, symlinks/hardlinks/devices, entries
escaping the extraction root. Paths canonicalized and required to stay under `work/<job>/`.
Conversion parameters are schema-validated; never interpolated into a shell.

## 5. Processing taxonomy

| Class | Examples | Contract |
|---|---|---|
| Conversion | LAS↔LAZ, format re-container, CRS reprojection, E57→LAS | must preserve declared attributes/CRS or report loss |
| Optimization | octree/LOD, COPC/EPT, tiling, compression, indexing | changes layout/LOD, not semantics; report order/quantization loss |
| Analysis | ground classification, DSM/DTM, normals, registration, noise removal, downsampling, crop/filter | produces derived data; never overwrite the source; options and model/version recorded |

Shared operations (merge, split, crop, filter, reprojection, downsampling, compression, spatial
index, metadata extraction, validation) are adapter options or pipeline steps, not a second
converter framework.

Pipeline composition (`A→B→C`) is deferred; one job performs one conversion step, and the API
chains jobs explicitly with manifests between them.

## 6. Output validation (publish gate)

Before publish, the worker must verify:
1. manifest parses against the schema, `schemaVersion` MAJOR supported;
2. every referenced asset exists and is non-empty;
3. SHA-256 for source (at start) and every output asset;
4. point/feature count > 0 and matches the manifest;
5. bounds finite, non-degenerate, inside the expected CRS domain;
6. CRS parses and equals the requested target;
7. hierarchy/LOD loads in a headless check (point clouds) or tileset validates (3D Tiles);
8. sample coordinates/attributes match the source within the declared tolerance.

A failure leaves the dataset unpublished and the job `failed` with `OUTPUT_VALIDATION_FAILED`.

## 7. Storage and publish

| Backend | Publish |
|---|---|
| Local FS | `work/<job>/out` → `datasets/<id>` via rename; manifest written last |
| HTTP static | upload immutable dir; cache by dataset id |
| S3-compatible | upload to `tmp/<job>/`, copy/rename prefix, manifest last; presigned read URLs generated at access time, never stored |
| NFS | read-only datasets only; rename atomicity not guaranteed |

The registry stores `{id, format, bounds, crs, pointCount, manifestUrl, createdAt}` only. The Layer
Manager consumes manifests and never needs converter knowledge.

## 8. Provenance

Record: source URI/size/SHA-256, converter name/version/image digest, validated options, executed
argv (secrets redacted), host/cgroup facts, thread count, locale (`LC_ALL=C`), timestamps, exit
code, warnings, output digests. Mark conversions `deterministic: false` unless measured; pin image
digests and thread counts for reproducible reruns.

## 9. Deferred

Brokers/Redis, multi-host scheduling, DAG composition, webhooks, distributed tracing, content
addressing, signed manifests. Add when a second host or a second stage exists.
