# ZeroBunker desktop app

The ZeroBunker desktop app (zero-knowledge cold storage on LTO tape, marketplace of storage
providers — see the server's `docs/V2-PROVIDERS.md`). One Tauri 2 app with a React + TypeScript UI;
the Rust side owns HTTP, tokens (OS keychain), encryption (age), provider secrets in transit and file
transfer. What an account sees depends on what it is:

- every account: customer mode (vaults, providers, payments per provider incl. Bitcoin, upload to
  every copy, seal, restore from a chosen copy, transfers, account);
- an account that owns a provider record: provider mode (`/provider`: onboarding, pricing, storage,
  payment accounts, approval status, archive/restore jobs with the tape bundle flows, tapes, monthly
  verification, income).

A switch at the top of the navigation moves between the modes the account has. Platform
administration (`role = admin`: provider review, users, vaults, payments, settings, audit log) is not
part of this app: it lives in the separate ZeroBunker Admin app. An admin account that signs in here
only gets a notice pointing there, and the app refuses `/admin` API paths.

ZeroBunker is split over three repositories:

| Repository | What |
| ---------- | ---- |
| [ZeroBunker/backend](https://github.com/ZeroBunker/backend) | The server (Go): API, background jobs, admin CLI |
| [ZeroBunker/ZeroBunker](https://github.com/ZeroBunker/ZeroBunker) | This desktop app (customers and storage providers) |
| [ZeroBunker/admin](https://github.com/ZeroBunker/admin) | ZeroBunker Admin, the desktop app for platform administrators |

| Folder         | What                                                        | Bundle id                     |
| -------------- | ----------------------------------------------------------- | ----------------------------- |
| `apps/client`  | The app (product name ZeroBunker)                         | `com.zerobunker.app`        |
| `packages/ui`  | Shared design tokens, theme, i18n setup and base components | (library, `@zerobunker/ui`) |

The app talks to the ZeroBunker server; its API contract is in the server's
`docs/ARCHITECTURE.md` and `api/openapi.yaml`.

Licence: [GNU AGPL-3.0](LICENSE).

## Prerequisites

- Node.js 24 and npm (npm workspaces; no pnpm/yarn)
- Rust 1.85 or newer, plus the Tauri 2 system prerequisites for your OS
  (https://tauri.app/start/prerequisites/)
- A running ZeroBunker server for anything beyond the UI (default https://api.zerobunker.eu in release builds, http://localhost:8080 in debug builds)

## Run in development

```sh
npm install
npm run dev              # the app (Vite on :1420)
```

UI-only review in a plain browser: `npm run dev -w @zerobunker/client` and open
http://localhost:1420/ — outside Tauri, dev builds install a fixture backend
(`apps/client/src/dev/mockBackend.ts`; `?as=client|provider`, `?out=1` signed out,
`?pstatus=draft|pending|rejected|…`); `?real=1` instead forwards the API calls to a dev server on
http://localhost:8080 (no Rust: uploads, keys and downloads need the real app). Neither is part of a build.

API address: the `ZEROBUNKER_API_URL` environment variable, else `api_base_url` in
`config.json` in the app's config folder, else `http://localhost:8080`. On a dev server, log in
with the server's dev accounts (`make dev-provider` there).

## Test

```sh
npm run typecheck        # client, ui
npm run lint
(cd apps/client/src-tauri && cargo test)
```

Tests marked `#[ignore]` need a running dev server and are opt-in, e.g.
`ZB_E2E=1 cargo test e2e -- --ignored --nocapture` in `apps/client/src-tauri` (full customer +
two-provider flow against the API at `ZEROBUNKER_API_URL` or localhost:8080). It needs the two
approved demo providers and leaves a customer, a vault and tapes behind, so run the API with the
server's `make run-e2e` (same API on :8080, but on the separate `vault_e2e` database with the demo
providers seeded) to keep the dev database clean.

## Build

```sh
npm run build            # release bundles (tauri build)
# or a quick debug app bundle:
(cd apps/client && npx tauri build --debug --bundles app)
```

Output: `apps/client/src-tauri/target/{release,debug}/bundle/`.
