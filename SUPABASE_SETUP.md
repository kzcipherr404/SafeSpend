# Supabase setup for Budgetwise

Budgetwise remains usable without Supabase. Cloud sync is enabled only when both `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set. Use the project's publishable key (or the legacy anon key); never use a `service_role` or secret key in this browser app.

## 1. Create the project and copy its public settings

1. Open the [Supabase Dashboard](https://supabase.com/dashboard) and create a project.
2. Open the project's **Connect** dialog, or open **Project Settings → API Keys**.
3. Copy the **Project URL** and the **Publishable key**. The legacy **anon** key also works; do not copy a secret/service-role key. Supabase recommends publishable keys in browser apps because RLS still controls what authenticated users can access. [API key guidance](https://supabase.com/docs/guides/getting-started/api-keys)
4. In the Budgetwise project folder, copy `.env.example` to `.env.local` and replace the two example values:

   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
   ```

5. Restart `npm run dev` after saving `.env.local`. Do not add a service role key to this file.

## 2. Configure email/password sign-in

1. In the Dashboard, open **Authentication → Sign In / Providers → Email** and enable email/password accounts.
2. Keep email confirmation enabled if you want account creation to require inbox access. If enabled, use the confirmation link before signing in.
3. Open **Authentication → URL Configuration**. Set the local Site URL to `http://localhost:5173` and add `http://localhost:5173/**` to Redirect URLs. When you deploy, add the exact HTTPS app URL as another redirect URL.
## 3. Create the encrypted sync tables and policies

1. Open **SQL Editor → New query**.
2. Open `supabase/migrations/202612310001_budgetwise_sync.sql` in this project, copy its full contents into the query, and click **Run**.
3. In a new query, open `supabase/migrations/202612310002_remove_totp_enforcement.sql` and run it if you have not already done so. This removes the earlier optional TOTP enforcement policies.
4. In another new query, open `supabase/migrations/202612310003_versioned_sync.sql`, copy its full contents, and click **Run**. It adds per-record revisions and the version-checking RPC used by the offline outbox.
5. Confirm the `encrypted_records` and `wrapped_data_keys` tables appear under **Table Editor**. RLS is enabled and forced for both; `anon` has no table grants. Authenticated users can access rows only when `user_id = auth.uid()`.
6. RLS policies restrict both tables to the signed-in user's `user_id`.

The records table stores each UUID, collection label, format version, server-generated sequence, AES-GCM IV, ciphertext, and sync timestamps. The wrapped-key table stores the PBKDF2 salt and iteration count plus AES-GCM IV and wrapped key. No financial plaintext or balance totals are sent to Supabase.

## 4. Allow only this project in the Content Security Policy

1. Replace `https://YOUR_PROJECT_REF.supabase.co` in `public/_headers` with the exact Project URL origin from step 1 (for example, `https://abcdefgh.supabase.co`). Keep the other CSP directives intact.
2. Add the same project URL and publishable key to your deployment's `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` build environment. Vite includes that one origin in the production HTML CSP. For Cloudflare Pages, open **Workers & Pages → your Pages project → Settings → Environment variables**, set those two values for Production (and Preview if needed), then redeploy. Legacy `VITE_SUPABASE_ANON_KEY` is also accepted.
3. Never add a wildcard Supabase host or any service-role credential.

## 5. Run the second-user RLS isolation test

The rollback-only pgTAP test in `supabase/tests/sync_rls.test.sql` creates two isolated test identities, inserts an encrypted row for the first, and asserts the second cannot select it or write rows as the first user. It also checks the second user cannot read the first user's wrapped key.

To run it against a local Supabase database:

1. Install the Supabase CLI using [Supabase's official instructions](https://supabase.com/docs/guides/local-development/cli/getting-started).
2. From the project folder run `supabase init` once to create the local CLI configuration.
3. Run `supabase start` to start the local database.
4. Run `supabase test db` and confirm `sync_rls.test.sql` passes. The command runs pgTAP SQL tests against the local database and rolls each test back. [CLI test reference](https://supabase.com/docs/reference/cli/introduction#supabase-test-db)
5. Run `supabase stop` when finished.

For a live project check, create two test users through Budgetwise with separate email addresses. Sync a sample record while signed in as user A. In a separate private browser profile, sign in as user B and sync; user B must receive an empty record set. Do not use real financial records for this test. The SQL test is the repeatable policy check; the live check verifies the deployed project has the migration applied.

## 6. Use sync on devices

1. In Budgetwise Settings, create/sign in to the Supabase account.
2. On the first device, enter a new **sync passphrase once** and choose **Sync encrypted data**. It wraps the random data key and is separate from the Supabase account password. It never goes to Supabase.
3. On another device, create/unlock the local vault, sign in to the same Supabase account, enter that sync passphrase once to link the device, then choose **Sync encrypted data**. Budgetwise downloads a local encrypted backup before merging and re-encrypting local records under the shared data key.
4. Once linked, the sync button works without entering the sync passphrase again. You can enable automatic syncing for 24 hours, 3 days, 1 week, or 1 month. It syncs while Budgetwise is open, online, and unlocked. The Settings panel shows conflict copies that can be restored. A conflict keeps the latest edit; a deletion beats an edit from an older server revision.
5. To change the sync passphrase, use **Change sync passphrase** on a device with the vault unlocked. Other devices need the new passphrase once to link again. Financial records do not need to be decrypted by Supabase.

Without `.env.local`, Supabase account controls are disabled and Budgetwise uses only IndexedDB and encrypted local backups.
