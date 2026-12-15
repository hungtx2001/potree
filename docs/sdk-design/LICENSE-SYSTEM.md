# License System Design

Scope: a license/entitlement system for a browser SDK. Goal is **commercial compliance and
friction**, not unbreakable DRM: any JavaScript that runs in the browser can be inspected and
patched. The design therefore optimizes for honest-customer enforcement, offline usability,
and zero impact on rendering.

## 1. Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| Payload edit (add `ent`) | Ed25519 signature over payload bytes | none if verifier is intact |
| Token sharing between customers | domain/host binding, short leases, revocation | shared token within the same domain is possible |
| Expiry edit | `exp`/`nbf` signed; clock rollback detection | OS clock manipulation beyond tolerance can extend a cached lease |
| Patch out the check in JS | paid code lives in separate package; server-side value for hard cases | determined attacker can bypass (accepted) |
| Key extraction | public key only in client; private key in HSM/KMS | public key is meant to be public |
| Revocation bypass | signed revocation list + lease TTL | offline device can run until lease expiry |
| Downgrade to old token | `fv` feature version + `iat` compared with stored state | requires storage tamper |

Non-goals: anti-tamper obfuscation as primary defense, per-frame online checks, hardware
fingerprinting, protecting the open-core code (it is BSD-2).

## 2. Token format

Compact, URL-safe, single-line:

```
v1.<b64url(payload)>.<b64url(ed25519_sig)>
```

- Signature is computed over the ASCII bytes `v1.<b64url(payload)>` — the exact bytes the
  client receives. No JSON canonicalization is needed, so no canonicalization bugs.
- Payload is UTF-8 JSON. UTF-8 is required; ASCII escapes are accepted but normalized.
- Base64url without padding (RFC 4648 §5).
- Max token size 8 KB; reject larger before parsing.

### Payload claims

| Claim | Type | Required | Meaning |
|---|---|---|---|
| `iss` | string | yes | issuer id, e.g. `lic.brand.example` |
| `sub` | string | yes | customer/organization id (opaque, no PII) |
| `jti` | string | yes | token id, used by revocation |
| `kid` | string | yes | signing key id |
| `iat` | number | yes | issued at (unix seconds) |
| `nbf` | number | no | not before |
| `exp` | number | yes | expiry |
| `ent` | string[] | yes | capability ids (`render.hq`, `io.geopackage`, …) |
| `tier` | string | yes | `trial` \| `pro` \| `enterprise` |
| `dom` | string[] | no | allowed hostnames; `*.example.com` wildcard, exact match otherwise |
| `seats` | number | no | named seats (informational for client; enforced by server for floating) |
| `fv` | number | yes | feature-version the token was issued for |
| `off` | number | no | max offline days (overrides server default) |
| `trial` | boolean | no | trial marker |
| `meta` | object | no | non-security metadata (customer name, order id) |

Rules:
- Client rejects unknown `ent` ids but keeps known ones (forward compatibility).
- Client rejects `fv` below its supported minimum and above its known maximum only with a
  warning (a newer token should not brick an older SDK).
- `exp - iat` guard: reject tokens with a lifetime longer than the issuer policy (e.g. > 400
  days) to limit accidental perpetual tokens.

## 3. Key management and rotation

- Algorithm: Ed25519. Client library: `@noble/ed25519` (MIT, small, audited) — chosen because
  WebCrypto Ed25519 support is not uniform across target browsers. Use WebCrypto only as an
  optional fast path, not the only path.
- Trust anchors: an embedded JSON key set in `@visoraq/pro`:
  ```json
  [{ "kid": "2026-01", "alg": "Ed25519", "publicKey": "base64url..." }]
  ```
- Private keys: license server only. Generate in HSM/KMS; never in repo, CI, or client.
- Rotation: publish a new `kid` at least one token lifetime before retiring the old key.
  Client accepts all embedded `kid`s until their `exp`; unknown `kid` → invalid.
- Emergency rotation: ship a new `pro` build with the replacement key and revoke the old `kid`
  in the signed revocation list.
- Enterprise on-prem: the customer's deployment may supply extra trust anchors through
  `configureLicense({ trustAnchors })`; the shipped set stays the vendor's.

## 4. Verification flow

```
bootstrap:
  token = readToken()                       // keychain/store, or build-time dev token
  if (!token) -> community
  parsed = parse(token)                     // size, version, base64url, JSON
  key    = trustAnchors[parsed.kid]
  ok     = ed25519.verify(sig, signedBytes, key)   // ~1-5 ms, once
  if (!ok) -> community, emit license_invalid
  if (now < nbf) / (now > exp) / (fv unsupported) -> community, emit expiry
  if (dom enforcement enabled && !hostMatches(dom, location.hostname)) -> community
  ent = new Set(parsed.ent intersect knownCapabilities)
  store lastSeen = max(lastSeen, now)
```

- Verification happens once per page load (and once after activation/refresh). Never per
  frame, never in a worker, never in a React subscription.
- Result is memoized as an immutable snapshot; `has()` is a `Set.has()`.
- Optional session cache in `sessionStorage` avoids re-verifying on route changes within the
  same tab; the cache key includes the token hash and `lastSeen`.

## 5. Activation, renewal, revocation

### Online activation

```
POST /v1/activate
{ "license": "<token>", "host": "app.customer.com", "sdk": "2.0.0", "instance": "<random uuid>" }
→ 200 { "activation": "<signed short-lived lease>", "serverTime": 1760000000 }
```

- The lease is another signed token (`typ: "lease"`), TTL default 24–72 h, containing the
  entitlement snapshot and `exp`.
- Activation is idempotent per `(jti, host)`.
- Failure modes: 401 invalid, 409 seat limit, 403 domain not allowed, 410 revoked.

### Offline

- License file import (`license.lic`) = long-lived signed token, `off` days.
- Enterprise air-gapped: activation happens through an offline request/response file signed by
  the vendor's offline signing service; the SDK only verifies.
- Offline verification never contacts the network.

### Revocation

```
GET /v1/revocations?epoch=<last>
→ { "epoch": 12, "revoked": ["jti-...", "jti-..."], "signature": "..." }
```

- Signed by the same key family; client pins `epoch` monotonically.
- Checked at activation and at most once per 24 h when online. Never during rendering.
- Revoked token → community at next verification; running session keeps features until the
  current lease `exp` (grace), then degrades. This avoids yanking a feature mid-edit.

### Clock rollback

- Store `lastSeen` in the most durable storage available (IndexedDB; fall back to
  localStorage).
- If `now < lastSeen - 24h`, refuse to extend offline use: require online refresh or degrade
  to community. Warn once in UI.

## 6. Server API surface (minimal)

| Endpoint | Method | Purpose |
|---|---|---|
| `/v1/activate` | POST | exchange license for lease, enforce domain/seats |
| `/v1/refresh` | POST | renew lease, re-evaluate revocation |
| `/v1/lease` | POST | floating-seat heartbeat (enterprise, every 10–15 min while active) |
| `/v1/revocations` | GET | signed revocation list, incremental by epoch |
| `/v1/keys` | GET | published key set for operators (optional, informational) |
| `/v1/deactivate` | POST | release a seat |

TLS only; no secrets in query strings; rate limit per `jti`/IP; audit log with activation ids.

## 7. Seats, floating licenses, enterprise

- Named seat: server tracks `(jti, seatId)`; client sends an opaque `instance` uuid.
- Floating seat: short lease (e.g. 15 min) renewed while the app is active; on close,
  `deactivate`. This is the only mode that requires periodic network traffic, and it is
  opt-in at the customer level.
- On-prem: the vendor ships a signing service image or a hardware token process; the SDK's
  trust anchor set is configured per deployment. Private key never leaves the customer's
  environment for their own tokens, or stays with the vendor for vendor-issued ones — choose
  per contract.

## 8. Client code sketch (shape only, not production)

```ts
export async function verifyLicense(
  token: string,
  opts: { anchors: PublicKey[]; now?: number; host?: string; known: Set<string> }
): Promise<LicenseState> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return community('malformed');
  const signed = `${parts[0]}.${parts[1]}`;
  let payload: Claims;
  try { payload = JSON.parse(b64uDecode(parts[1])); } catch { return community('malformed'); }
  const key = opts.anchors.find(k => k.kid === payload.kid);
  if (!key) return community('unknown_key');
  const ok = await ed25519.verify(b64uDecode(parts[2]), utf8(signed), key.publicKey);
  if (!ok) return community('bad_signature');
  const now = opts.now ?? Date.now() / 1000;
  if (payload.nbf && now < payload.nbf) return community('not_yet');
  if (now > payload.exp) return community('expired');
  if (opts.host && payload.dom?.length && !matchesAny(payload.dom, opts.host))
    return community('domain');
  return {
    tier: payload.tier,
    expiresAt: payload.exp,
    capabilities: new Set(payload.ent.filter(c => opts.known.has(c))),
    jti: payload.jti,
  };
}
```

## 9. Performance and integration rules

- Verification once per bootstrap/activation: measurable in milliseconds, outside frame and
  load hot paths.
- No `fetch` in constructors or renderer setup; activation is an explicit UI/API action.
- No license code in workers; worker bundles stay byte-stable (important for the inlined WASM
  chunks and the current 3.9 MB tarball budget).
- Cached snapshot is immutable; `has()` is allocation-free.
- Add a regression benchmark: a 60-frame camera run with an instrumented provider must record
  **zero** calls.

## 10. Privacy and operations

- Activation payload: license id, host, SDK version, random instance id. No user identity, no
  dataset info, no IP-derived fingerprint beyond server logs.
- Data retention policy for activation/audit logs must be documented for GDPR review.
- Clock, timezone and browser differences are handled server-side via `serverTime` in the
  activation response; client stores offset, not absolute trust.

## 11. What cannot be protected (must be stated in commercial docs)

- A determined user can patch the browser bundle and enable paid modules. The design raises
  cost and supports audit/compliance, not absolute control.
- High-value logic (batch processing, conversion services, proprietary data pipelines) should
  run server-side or in a signed native component where enforcement is real.
