# Budget Tracker

A private, offline-first budget PWA for Zambia (ZMW). The starter includes a responsive navigation shell, initial Home / Transactions / Budgets / Settings screens, and a Dexie repository boundary for future data work.

## Local development

```sh
npm install
npm run dev
```

Run `npm test` for the shell tests and `npm run build` for a strict TypeScript check plus production build.

## GitHub Pages

The GitHub Actions workflow builds with the repository name as Vite’s base path, so project pages load their assets from `/<repository>/`. User and organization sites ending in `.github.io` use `/`. In repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**.

## Data boundary

All IndexedDB reads and writes go through `src/data/repository.ts`. Amount fields use integer ngwee, and repository writes reject non-integer or unsafe values.
