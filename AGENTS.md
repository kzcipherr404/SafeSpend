# Budgetwise project rules

- Build a private, offline-first mobile money budget PWA for Zambia. Currency is ZMW.
- Use React, strict TypeScript, Vite, Tailwind CSS, Dexie (IndexedDB), vite-plugin-pwa, and Vitest.
- Supabase is the only permitted external service. It may receive authentication data and encrypted record envelopes only. Do not add analytics, other third-party requests, or AI features.
- Store money as integer ngwee. Never use floating-point values for money.
- Route all database access through one repository layer.
- Give every financial record a stable UUID, updatedAt timestamp, and deletedAt soft-delete timestamp. Compute balances from transactions; never sync stored balance totals.
- Migrate existing records and backup formats without data loss. Sync metadata may be visible for synchronization, but financial record contents must remain encrypted.
- Design mobile-first from 360px wide, adapting to desktop. Interactive touch targets must be at least 44px.
- Never log financial data to the console.
- Work only on the phase the user specifies. Run tests and the production build before reporting completion.
