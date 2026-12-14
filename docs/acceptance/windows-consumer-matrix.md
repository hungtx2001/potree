# Windows consumer matrix — packed `potree2` tarball

Date: 2026-12-13
Host: Windows 10 (npm 11.21.3, Node 24.23.0)
Harness: `scripts/verify-package.mjs`, run with `POTREE_BROWSER_GPU=1`
Result: **23 / 23 checks pass**, exit code 0.

## 1. Tarball

```
potree2-2.0.0-alpha.1.tgz   4,619,182 bytes packed / 9,531,642 unpacked
```

Every scenario installs that `.tgz` into a fresh project under
`%TEMP%\potree2-consumers-*`; nothing uses `npm link`, a workspace or a source
alias. The tarball is produced by `npm pack --ignore-scripts` from a fresh
`npm run build` of this commit.

Contents check (13 assertions): `dist/potree.{js,cjs,d.ts,d.cts}`,
`dist/core.*`, `dist/react.js`, `dist/cesium.js`, `dist/potree.css`,
`resources/icons/close.svg`, `package.json`; and no `src/`, `tests/`,
`examples/`, `pointclouds/`, `node_modules/` or orchestration files.

## 2. Scenarios

| # | Scenario | What it proves | Time |
| --- | --- | --- | ---: |
| 1 | Node ESM + CJS + headless import | `.` import works from both module systems | 5.7 s |
| 2 | TypeScript NodeNext | declarations resolve under `moduleResolution: nodenext`, ESM + CJS types | 7.3 s |
| 3 | Vite vanilla production build | browser bundle, CSS emitted | 8.7 s |
| 4 | Vite React 19 (`StrictMode`) | `potree2/react` production build | 9.7 s |
| 5 | Webpack 5 | ESM **and** CJS consumer bundles, css-loader/style-loader | 12.8 s |
| 6 | Next.js 15 | client-only dynamic import, SSR-safe build | 22.7 s |
| 7 | Cesium 1.135 | `potree2/cesium` builds with the Cesium peer installed | 17.7 s |
| 8 | Subpath deployment | production build with `base: '/apps/potree/'` | 6.3 s |
| 9 | CSS scoping | every rule scoped to `.potree_container`, no bare `:root` | — |
| 10 | Packed-consumer browser | the built app loads Potree2/1, LAZ, COPC, EPT-bin/laz/zst from the tarball | 6.8 s |

The browser check (10) runs on the physical GPU in this round
(`POTREE_BROWSER_GPU=1`), so the packed package is not only built but rendered.

## 3. Windows-specific defects found by this matrix

| ID | Symptom | Fix |
| --- | --- | --- |
| C1 | All `package/dist/*` tarball assertions failed although the files were present | Windows `tar` emits CRLF; entries were compared with a trailing `\r`. Split on `/\r?\n/` |
| C2 | TypeScript consumer failed: `Cannot find namespace 'NodeJS'` in `dist/viewer/profile.d.ts` | declaration build now uses `tsconfig.build.json` (`types: ["vite/client"]`); `setTimeout` no longer infers a Node type into the published `.d.ts` |
| C3 | Packed-consumer browser: `preview server did not start` | `vite preview` binds `::1` for `localhost` on Windows; added `--host 127.0.0.1` |
| C4 | 23/23 checks passed but the process exited 1 | `rmSync` of the temp tree hit `EPERM` while Windows still held handles; cleanup now retries and warns instead of failing the run |

C1 and C2 were real package defects that a Linux CI could not see: C2 would have
broken every browser-only TypeScript consumer of the published package.

## 4. Not covered

- `npm link` / workspace resolution: deliberately excluded, the tarball is the
  contract.
- SSR *rendering* of `potree2/react` (Next builds client-only by design; the
  entry imports `window`-dependent code only inside effects).
- `@ngageoint/geopackage` and `sql.js` optional peers: the Cesium/GeoPackage
  runtime path needs live data and is covered by unit tests with mocks only.
- pnpm/yarn installs: npm only.
