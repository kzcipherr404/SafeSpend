# Budget Tracker

A private, offline-first budget PWA for Zambia (ZMW). It includes five account wallets (Airtel Money, MTN MoMo, Zamtel, Cash, and Bank), opening balances, income / expense / transfer tracking, and local transaction search and filters.

## Local development

```sh
npm install
npm run dev
```

Run `npm test` for the shell tests and `npm run build` for a strict TypeScript check plus production build.

## GitHub Pages

The GitHub Actions workflow builds with the repository name as Vite’s base path, so project pages load their assets from `/<repository>/`. User and organization sites ending in `.github.io` use `/`. In repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

## Data boundary

All IndexedDB reads and writes go through `src/data/repository.ts`. Financial records are encrypted as AES-GCM 256-bit ciphertext with a fresh IV per record. The random data key is wrapped by a PBKDF2-SHA-256 key using a random salt and 600,000 iterations. The passphrase and unwrapped key are never written to storage. Unlocking keeps the key in memory until manual lock or five minutes without activity.

The first vault setup encrypts existing local starter records and seeds the five accounts if there are no accounts yet. Transfers move principal between wallets without adding spending; any attached fee reduces the source wallet and counts as spending. A forgotten passphrase cannot be recovered. Wiping the vault permanently removes records and the wrapped data key from this device.
