# Budgetwise

Budgetwise is a private, offline-first budget app for Zambia (ZMW). It stores financial data in the browser’s IndexedDB and encrypts each record locally. Supabase is optional: when configured, it receives authentication requests and encrypted record envelopes only. The app works fully without an account or network connection.

## Screenshots

Replace these placeholders with screenshots from the running app:

- **Home:** `docs/screenshots/home.png` — dashboard, safe-to-spend card, and reports.
- **Transactions:** `docs/screenshots/transactions.png` — search, filters, and SMS import.
- **Budgets:** `docs/screenshots/budgets.png` — monthly budgets, recurring bills, and savings goals.
- **Settings:** `docs/screenshots/settings.png` — account balances, encrypted backup, and vault controls.

## Set up locally

Requirements: Node.js 22 or newer and npm.

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite. The development server is for local iteration. To test the built PWA, its install flow, and the production CSP:

```sh
npm test
npm run build
npm run preview
```

Open the localhost preview URL printed by Vite. Install from the browser menu. The first visit needs to load online so the service worker can cache the app; later launches can work offline.

## Cloudflare Pages

Create a Pages project connected to this repository with build command `npm ci && npm run build` and output directory `dist`. The public landing page is at `/`; the web app is at `/app/`. The PWA manifest and service worker are scoped to `/app/`. The `public/_headers` file is copied into `dist` and supplies the response security headers. No Pages Functions, Worker, or other backend is required.

## Local data and backup

The random AES-GCM data key is wrapped with a PBKDF2-SHA-256 key using a random salt and 600,000 iterations. The passphrase and unwrapped data key are kept out of IndexedDB. Each stored business record has a stable UUID plus `updatedAt` and `deletedAt` sync metadata. The metadata is authenticated as AES-GCM additional data; financial payloads stay encrypted. Deletes retain tombstones. Local numeric IDs remain for same-device account links. Balances are derived from opening balances and transactions, not stored as synced totals.

Backup export writes format v2 with the sync fields. Import also accepts v1 backups and upgrades their records after verifying the backup passphrase. A backup contains encrypted record payloads and wrapped key metadata; restoring requires the backup’s passphrase. A forgotten passphrase cannot be recovered. Optional Supabase sync uses a separate passphrase to wrap the shared random data key. Enter it once for the first device and once when linking another device. The account password and sync passphrase are never sent to the same service: only the account password is sent to Supabase Auth, while the sync passphrase is used locally by Web Crypto. Before linking to an existing cloud account, the app downloads an encrypted local backup.

When signed in and linked, encrypted record edits are placed in a local IndexedDB outbox. The Sync button works without the passphrase after a device is linked. Automatic sync can be enabled for 24 hours, 3 days, 1 week, or 1 month; it runs while Budgetwise is open, online, and unlocked. Server writes use per-record optimistic versions. A conflict keeps the latest update, while tombstones prevent stale edits from reviving deleted records. Losing copies remain encrypted in a local conflict log and can be restored from Settings. SMS imports with the same provider and transaction ID are treated as duplicates.

See [SUPABASE_SETUP.md](SUPABASE_SETUP.md) for exact Dashboard, CSP, and second-user RLS test steps. Put credentials in `.env.local` and use only the public publishable/anon key.

## Windows desktop app

The desktop version uses Tauri 2 and the same React frontend and IndexedDB repository. It remains usable offline and uses the configured Supabase project for encrypted sync when online. The desktop build disables the PWA service worker and applies a strict WebView CSP that only allows the configured Supabase project origin.

On Windows, install the current Rust toolchain and Microsoft C++ Build Tools, then run `npm ci` and `npm run tauri:dev`. To build local installers, run `npm run tauri:build`; the command downloads the Tauri CLI through npm if it is not cached. It creates NSIS and MSI installers under `src-tauri/target/release/bundle/`. WebView2 is required to run the installed app and is available on supported modern Windows versions.

Pushing a tag such as `v0.1.0` builds both installers and publishes them to GitHub Releases with `SHA256SUMS.txt`. Add the Supabase project URL as repository variable `VITE_SUPABASE_URL` and the public key as repository secret `VITE_SUPABASE_PUBLISHABLE_KEY` if release installers should include cloud sync. The service role key must never be used.

## Security checks

```sh
npm test
npm run build
npm audit
```

See [THREAT_MODEL.md](THREAT_MODEL.md) for assets, attacker assumptions, mitigations, and boundaries.
