# Budgetwise threat model

## Scope and assumptions

Budgetwise is a static, client-side PWA and a Windows desktop app built with Tauri 2. Financial records are encrypted before they are written to IndexedDB. Static app files are hosted as public assets or bundled into the desktop installer. The design assumes the browser/WebView, operating system, device, and the user’s passphrase are not already compromised.

## Assets

- Account balances, transactions, categories, payees, notes, bills, goals, and planning dates.
- The random AES-GCM data key and decrypted records while the vault is unlocked.
- The wrapped data key and encrypted records in IndexedDB.
- Clear sync envelope metadata: each record’s UUID, update timestamp, and deletion timestamp.
- Encrypted backup files and the passphrase needed to restore them.
- The HTML, JavaScript, CSS, service worker, manifest, and icons that make up the app.

## Threats and mitigations

| Threat | Mitigation | Remaining boundary |
| --- | --- | --- |
| Script injection through pasted SMS or imported JSON | React renders supplied text as text; there are no `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or dynamic code paths. SMS input is capped at 1 MB. Backup input is capped at 16 MB, structurally validated, passphrase checked, and every encrypted record is authenticated before the database replacement transaction starts. | A malicious extension or compromised browser can still inspect the page and its data. |
| Stored or reflected XSS from local records | Records render through React text nodes. Production CSP disallows inline scripts and inline styles, and allows scripts, styles, workers, images, and connections only from the app’s own origin. Dynamic chart bars use SVG attributes rather than inline style attributes. | A malicious release that is served from the trusted origin can still run as the app. |
| Framing or content-type confusion | Cloudflare Pages headers set `frame-ancestors 'none'`, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`. | Other static hosts must be configured to send equivalent response headers. The HTML CSP meta policy cannot enforce `frame-ancestors`. |
| Reading or changing IndexedDB records | AES-GCM provides authenticated encryption per record with fresh IVs; PBKDF2-SHA-256 uses at least 600,000 iterations and a random salt. Altered records fail authentication. | Encryption does not protect records while unlocked or against a compromised device/browser. IndexedDB record counts and ciphertext sizes remain observable. |
| Tampering with clear sync metadata | UUID, `updatedAt`, and `deletedAt` are also inside the ciphertext and authenticated as AES-GCM additional data. | The values and their changes remain visible to local storage inspection and Supabase. |
| Theft or interception of a backup file | Backups contain encrypted record payloads and wrapped key metadata, not the passphrase. Restore checks the backup passphrase and authentication tags before replacing local data. | Anyone with the backup and its passphrase can decrypt it. Store the passphrase separately and protect both. |
| Remote code or network exfiltration | Supabase is optional and is the only external origin allowed by CSP. Cloud rows contain AES-GCM ciphertext, IVs, UUIDs, collection/version/sequence and timestamps; the wrapped key uses a separate local sync passphrase. | Hosting or build pipeline compromise can replace trusted static files. Sync metadata and ciphertext size remain visible to Supabase. |
| Compromise of desktop web content | Tauri desktop builds disable the service worker. The WebView CSP allows local app assets, Tauri IPC, and only the exact Supabase project origin supplied at build time. | The Windows installer is not code-signed by this workflow. A compromised release account can publish a malicious installer. |
| A new service worker replacing cached app files | The app prompts before activating a detected update; the update and service worker are same-origin. | Accepting a malicious update from a compromised hosting account can compromise future sessions. |
| Denial of service via pasted text or backup file | SMS text is limited to 1 MB; backup files are limited to 16 MB in the UI, restore records are capped at 20,000 per collection, and encrypted records are authenticated in batches of 50. | Browser storage exhaustion and resource limits are outside the app’s control. |

## Content Security Policy

The production HTML includes a CSP meta policy and Cloudflare Pages receives the full policy from `public/_headers`. The only remote origin is the configured Supabase project URL; replace the placeholder in `public/_headers` before deployment:

```text
default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self'; script-src-attr 'none'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'self' https://YOUR_PROJECT_REF.supabase.co; worker-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'
```

The policy intentionally has no `unsafe-inline`, `unsafe-eval`, or wildcard source. `frame-ancestors` is delivered as an HTTP header because browsers ignore it in a CSP meta element. Vite development mode does not apply the production policy so its local HMR can work; production builds include the configured project origin and `public/_headers` must match it.

The Tauri desktop runtime uses a separate strict policy with `worker-src 'none'` and `manifest-src 'none'`; its only non-local connection origin is the exact configured Supabase project. The desktop build substitutes a no-op PWA update hook and does not generate a service worker or manifest link.

## Dependency review

The lockfile resolves Vite to 6.4.6, the fixed release for the [2026 Vite dev-server code injection advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7). The resolved `serialize-javascript` is 7.1.7, above the affected versions in the [serialize-javascript advisory](https://github.com/advisories/GHSA-5c6j-r48x-rmvq). `deepmerge` 4.3.1 is a development-only transitive dependency of `vite-plugin-pwa` → `workbox-build` → `@rollup/plugin-node-resolve`; GitHub [withdrew the reported prototype-poisoning advisory](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) and states it does not describe a security vulnerability. The app does not ship these build dependencies in its browser bundle.

`npm audit` could not reach `registry.npmjs.org` in this environment (`ENOTFOUND`), so the full npm advisory database check could not complete. Re-run `npm audit` in a network-enabled environment as part of dependency updates. `npm ls --depth=0` completed and showed the installed direct dependencies.

## Not protected

- A compromised or unlocked device, browser, browser extension, operating system, or hosting/build account.
- A weak, reused, disclosed, or forgotten passphrase. There is no passphrase recovery.
- Data visible while the vault is unlocked, including screenshots, clipboard contents, accessibility tooling, or physical observation.
- The contents of backups if both the backup file and its passphrase are exposed.
- Supabase availability; local encrypted data remains usable when the service is offline.
- Availability of the hosting service, browser storage, or service worker cache.
