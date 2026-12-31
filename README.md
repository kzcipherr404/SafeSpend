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

Create a Pages project connected to this repository with build command `npm ci && npm run build` and output directory `dist`. The `public/_headers` file is copied into `dist` and supplies the response security headers. No Pages Functions, Worker, or other backend is required.

## Local data and backup

The random AES-GCM data key is wrapped with a PBKDF2-SHA-256 key using a random salt and 600,000 iterations. The passphrase and unwrapped data key are kept out of IndexedDB. Each stored business record has a stable UUID plus `updatedAt` and `deletedAt` sync metadata. The metadata is authenticated as AES-GCM additional data; financial payloads stay encrypted. Deletes retain tombstones. Local numeric IDs remain for same-device account links. Balances are derived from opening balances and transactions, not stored as synced totals.

Backup export writes format v2 with the sync fields. Import also accepts v1 backups and upgrades their records after verifying the backup passphrase. A backup contains encrypted record payloads and wrapped key metadata; restoring requires the backup’s passphrase. A forgotten passphrase cannot be recovered. Optional Supabase sync uses a separate passphrase to wrap the shared random data key. Enter it once for the first device and once when linking another device. The account password and sync passphrase are never sent to the same service: only the account password is sent to Supabase Auth, while the sync passphrase is used locally by Web Crypto. Before linking to an existing cloud account, the app downloads an encrypted local backup.

When signed in and linked, encrypted record edits are placed in a local IndexedDB outbox. The Sync button works without the passphrase after a device is linked. Automatic sync can be enabled for 24 hours, 3 days, 1 week, or 1 month; it runs while Budgetwise is open, online, and unlocked. Server writes use per-record optimistic versions. A conflict keeps the latest update, while tombstones prevent stale edits from reviving deleted records. Losing copies remain encrypted in a local conflict log and can be restored from Settings. SMS imports with the same provider and transaction ID are treated as duplicates.

See [SUPABASE_SETUP.md](SUPABASE_SETUP.md) for exact Dashboard, CSP, and second-user RLS test steps. Put credentials in `.env.local` and use only the public publishable/anon key.

## Security checks

```sh
npm test
npm run build
npm audit
```

See [THREAT_MODEL.md](THREAT_MODEL.md) for assets, attacker assumptions, mitigations, and boundaries.
