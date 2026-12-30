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

All IndexedDB reads and writes go through `src/data/repository.ts`. Amount fields use integer ngwee, and repository writes reject non-integer or unsafe values. Transfers move principal between wallets without adding spending; any attached fee reduces the source wallet and counts as spending. Existing starter transactions are upgraded into the Cash wallet when the database schema migrates.
