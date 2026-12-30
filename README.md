# Budgetwise

Budgetwise is a private, offline-first budget app for Zambia (ZMW). It stores financial data in the browser’s IndexedDB and encrypts each record locally. It has no backend, analytics, or third-party runtime requests.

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

The random AES-GCM data key is wrapped with a PBKDF2-SHA-256 key using a random salt and 600,000 iterations. The passphrase and unwrapped data key are kept out of IndexedDB. A backup contains encrypted records and the wrapped key metadata; restoring requires the backup’s passphrase. A forgotten passphrase cannot be recovered. Each browser/device keeps a separate local vault unless the user exports and imports a backup.

## Security checks

```sh
npm test
npm run build
npm audit
```

See [THREAT_MODEL.md](THREAT_MODEL.md) for assets, attacker assumptions, mitigations, and boundaries.
