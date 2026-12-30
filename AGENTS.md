# Budget Tracker project rules

- Build a private, offline-first mobile money budget PWA for Zambia. Currency is ZMW.
- Use React, strict TypeScript, Vite, Tailwind CSS, Dexie (IndexedDB), vite-plugin-pwa, and Vitest.
- Do not add a backend, analytics, third-party requests, or AI features.
- Store money as integer ngwee. Never use floating-point values for money.
- Route all database access through one repository layer.
- Design mobile-first from 360px wide, adapting to desktop. Interactive touch targets must be at least 44px.
- Never log financial data to the console.
- Work only on the phase the user specifies. Run tests and the production build before reporting completion.
