# Sri Bhaskara CRM security patch

26 December 2026 · Source release for local verification and controlled deployment

The patch addresses all 13 items in the source review. It also adds controls and checks for the four previously unverified areas. The results below describe the included files and isolated tests. There was no production deployment, live-site test, patient-data access or deletion.

## Findings and changes

| Review item | Change and verification |
|---|---|
| 01 · High · Inactive staff | A restrictive active-role policy protects patient tables. Call and assignment functions recheck the actor. The browser clears the workspace when access is denied. Local database and browser scenarios covered inactive staff and active account deactivation. |
| 02 · Medium · Excess edit scope | The database allows direct lead status updates and notification read timestamps only. The app submits only approved fields. Database tests covered own-lead status, cross-user denial and protected fields. |
| 03 · Medium · Partial assignment | Only the transactional assignment function updates the owner, assignment history and activity. Browser tests found no second write on error. A simulated interrupted history write rolled the database changes back. |
| 04 · Medium · Notification privacy | New database alerts omit patient names and phone numbers. The browser uses fixed text for legacy and new alerts. Test messages with private fixture text stayed out of desktop alerts. Links resolve against the current permitted leads. |
| 05 · Medium · Staff passwords | Creation and reset share one policy of 12–128 characters, uppercase, lowercase, number and non-whitespace symbol. Both handlers and the UI were tested. Existing credentials remain unchanged. |
| 06 · Medium · Error disclosure | Staff APIs return controlled messages and request IDs, and log only limited metadata for failures. Browser code discards untrusted exception text. Tests used simulated private errors. |
| 07 · Low · Staff action limits | Each active admin has separate one-minute windows for listing accounts (30), creating accounts (10), resetting passwords (10) and deleting accounts (5). Server-side counters are shared across workers. Tests cover quota enforcement, recovery and separation between admins. |
| 08 · Low · Validation | New entries have length and format checks in the database and forms. Staff payloads are limited to 8 KiB. Tests cover Indian mobile numbers, Telugu names, invalid outcomes, notes, callback times and malformed requests. Historical records are not rewritten. |
| 09 · Low · Admin routes | The navigation and routes enforce the same role rules. Browser tests exercised the eight screens and direct navigation to restricted views. The database and staff functions remain authoritative. |
| 10 · Low · CORS | Only explicitly configured browser origins receive cross-origin permissions. Requests still require verified authentication and an active admin. Tests covered preflight, missing configuration and rejected origins. |
| 11 · Low · Edge dependencies | Both functions pin Supabase JS 2.120.1, with identical frozen Deno locks. The nine dependency versions and integrity values match the npm lock. Deno type checks and lint passed. |
| 12 · Low · Recharts | Removed the unused, deprecated Recharts dependency. The production build and reports passed the local checks. |
| 13 · Low · Node.js | The project now declares Node 24.x and includes .nvmrc. A clean install and build used Node 24. |
| V1 · Shared devices | An identity change remounts the private workspace. Late responses cannot populate the new account. Simulated switches, failed refreshes, retries and CSV contents were checked in Chromium. |
| V2 · Session and identity | The browser has a 15-minute idle sign-out. Enrolled admins must use an authenticator before gaining database or staff administration access. Enrollment and challenge screens were tested with a simulated provider. Actual account enrollment, server timeouts and sign-in limits require project administration. |
| V3 · Hosting | Vercel and Netlify policies cover framing, script origins, content types, referrer, permissions and caching. Chromium tests used the configured response headers. The deployed host’s TLS, redirects, HSTS and effective headers remain unverified. |
| V4 · Local server | Development and preview now default to loopback. The local binding and package scripts were checked. Actual firewall settings remain outside the source release. |

## Dependency review

The original npm lockfile reported two affected package entries, one high and one moderate, in the React Router dependency chain. Four advisory notices applied to the package versions. They were GHSA-wrjc-x8rr-h8h6, GHSA-337j-9hxr-rhxg, GHSA-7m2v-44vx-v55w and GHSA-x8j4-g9rr-8j87. These describe published package advisories. Application exposure was not confirmed.

React Router DOM and React Router were upgraded from 6.30.6 to 7.18.8. React stays on 18.3.1. The patched application lockfile and separate test lockfile returned zero known findings in the npm registry check. This is a point-in-time result. New advisories can appear later.

## Repeat the isolated checks

Run in the project root using Node 24 and Deno 2. The test folder has its own lockfile for PGlite and Playwright. Use an installed Chromium executable. Package installation and initial Deno dependency resolution may require registry access.

```sh
npm ci --ignore-scripts --no-audit
npm ci --prefix tests --ignore-scripts --no-audit
npm test
npm run build
node tests/run-db.mjs
node tests/run-db.mjs --legacy
node tests/run-db.mjs --legacy --preserve
deno check --config supabase/functions/admin-create-user/deno.json --frozen-lockfile supabase/functions/admin-create-user/index.ts
deno check --config supabase/functions/admin-user-management/deno.json --frozen-lockfile supabase/functions/admin-user-management/index.ts
deno test --config supabase/functions/admin-create-user/deno.json --frozen-lockfile tests/edge_test.ts
deno lint supabase/functions tests/edge_test.ts
CHROMIUM_PATH=/path/to/chromium node tests/browser.mjs
```

For Windows PowerShell, set `$env:CHROMIUM_PATH` to the installed browser executable path before running `node tests/browser.mjs`.

The nine Node tests cover policy helpers, dependency consistency and HTTP headers. Seven Deno tests use a mock transport, including simulated account operations. The Chromium suite uses a synthetic Supabase adapter and intercepts all browser traffic. It checks error handling, access transitions, authenticator setup and sign-in, lead work and export privacy. The production application never imports the test adapter.

The database runner uses in-memory PostgreSQL with simulated Supabase identity and role functions. It applies both migrations twice. The preservation run compares every field of the synthetic staff and CRM rows before and after the upgrade. The original uploaded migration set was also checked separately. Never paste test fixtures into a hosted database.

The following optional registry checks send dependency metadata to npm. They do not test the CRM site.

```sh
npm audit --package-lock-only --ignore-scripts
npm audit --prefix tests --package-lock-only --ignore-scripts
```

## Deployment and remaining decisions

Follow [README.md](README.md) for the exact order. Set CRM_ALLOWED_ORIGINS before publishing the updated staff functions. Verify that the hosting and Supabase project settings match the intended environment. Confirm provider sign-in throttling, session duration, authenticator setup and recovery, audit-log retention and workstation locks. Staff must enrol individually. The client timeout supplements server controls.

The ZIP contained no identified exposed service-role key. There is no evidence from this archive alone that key rotation is necessary. If separate deployment records or Git history reveal private credentials, rotate them through the provider and update the protected server environment.

The local tests cannot establish live Supabase Auth, PostgREST, Realtime, service permissions, deployment headers or operating-system notification behaviour. Before release, verify these in a segregated nonproduction environment with synthetic staff and enquiries. Check custom integrations before narrowing grants. Production rollout requires separate authorisation.

## Rollback

Keep a versioned copy of the previous application and Edge Functions, origin settings and a schema-only backup of the pre-release functions, policies, triggers and grants. Each new SQL script runs in its own transaction. If a script fails, stop the rollout, retain the error privately and review the failed transaction. A successful first script remains effective if the second fails.

If the release fails after deployment, restrict workspace access while resolving it. Prefer rolling the application forward with a targeted fix while keeping the database protections. A previous frontend or staff function may be incompatible with the new permissions or MFA checks. Rehearse any code rollback in isolation. If a database reversal is necessary, have the database owner prepare a reviewed, definition-only change from that project’s backup. Do not reset the database, rerun old repair scripts or replace current patient records with a backup. No automated downgrade is provided because the installed pre-release definitions are unknown.
