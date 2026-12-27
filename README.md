# Sri Bhaskara CRM

This release contains the React, TypeScript and Vite application, the Supabase PostgreSQL migrations and the two staff administration Edge Functions. Read [the verification record](SECURITY_PATCH.md) for the changes, tests, remaining configuration and rollback guidance.

## Assignment notification update

The source includes the previous security release. If you already deployed that release, use the notification steps below. Otherwise, complete the full upgrade in the next section. The files in this package do not change a running site by themselves.

1. **Check the database first.** Run the whole of `supabase/diagnostics/Check_Assignment_Notifications.sql` as project owner in the Supabase SQL Editor. It uses a read-only transaction and rolls back. Leave the three strings empty for configuration checks. To inspect an existing synthetic assignment, fill in the lead UUID, recipient UUID and the timestamp just before that change, including the UTC offset. Leave IDs and results private. This script performs no assignment.
2. **Read the results.** Check the actual RPC definition for a history insert, the enabled assignment trigger and possible duplicates. For a current test assignment expect one matching history event and one matching recipient alert, also visible as the caller under RLS. An alert can already have been read. The current trigger gives the alert the same timestamp as the assignment. Older custom formats may need manual comparison. Check that Realtime publishes notification inserts. A publication entry alone cannot establish browser delivery.
3. **Apply the migration after review.** With the security release in place, run `supabase/assignment_notifications.sql` as project owner. First rehearse on a test project. This transactional migration repairs the writer, the CRM assignment triggers, the inbox policy and publication membership. It preserves past rows and adds an inbox index. Choose a quiet period for larger tables. It stops on conflicting RPC signatures, disabled publication inserts, custom row filters or missing event columns. Review custom triggers and policies individually. It does not replay missed alerts, merge historical rows or remove unrelated triggers.
4. **Publish the rebuilt client.** Use the settings and build steps below. Run the checks again after the migration. In a separate test environment, use two separate browser profiles for one admin and one active caller. Assign a synthetic lead to the caller, check for one new bell item without refreshing, open it and check the lead and read receipt. Unassign and assign again for a fresh event. Saving an unchanged owner does nothing. Verify a reconnect and focus recovery. Use a different caller in staging to check direct transfers.

### What changed and how to verify it

In the earlier browser a missed event could leave the bell stale until a manual reload. The subscription now listens only for the signed-in recipient, shows incoming inserts immediately, and checks the latest 50 accessible alerts on connection, reconnection, restored network, focus, tab visibility and every 30 seconds. Background tabs may delay timers. It merges by notification ID, so two genuine assignments to a lead remain separate. The bell works without desktop permission. Desktop alerts require permission and an open session. The menu reports delivery problems and the browser console logs only the status and a general reason. A failed assignment RPC is shown to the admin with no direct-write retry.

Polling can recover an existing alert after an event is missed. It cannot recreate an alert that the database never wrote. The local tests use a new PostgreSQL database in memory, synthetic staff identities and Chromium with simulated Auth, Realtime, desktop notifications and timer advancement. They do not establish hosted Realtime latency, real browser permissions or production configuration.

After `npm ci`, install test dependencies and run the following from the project root. Set `CHROMIUM_PATH` to a locally installed Chromium executable for both browser tests.

```sh
npm ci --prefix tests
npm test
npm run build
node tests/run-db.mjs
node tests/run-db.mjs --legacy --repair
node tests/run-db.mjs --legacy --preserve
node tests/assignment-browser.mjs
node tests/browser.mjs
```

## Full upgrade from an earlier CRM without the security release

**The ZIP is a source package. Uploading the web interface alone leaves the existing database rules in place.** This upgrade needs the three SQL scripts below, both updated functions and a rebuilt frontend. Plan these as one release.

1. Keep the previous application and functions, and a restricted copy of the existing schema, grants, policies and function definitions. Confirm normal backup and recovery procedures. Use a nonproduction project with fictional data to rehearse the release. Keep live patient data out of test fixtures.
2. Confirm that the existing project has the eight CRM tables and enum types from `supabase/schema.sql`. Check that the project owner has access to the standard Supabase Auth functions, the MFA factor metadata and the Realtime publication. Review custom policies, integrations or other applications that use these tables. This release restricts direct writes by the authenticated role.
3. Run the read-only checks above. As database owner, apply **`supabase/security_hardening.sql`**, **`supabase/admin_rate_limits.sql`** and **`supabase/assignment_notifications.sql`** in that order. Each script is transactional and rerunnable. The first replaces the assignment, call and notification functions. The second creates a private counter table and service-only action limiter. The third completes the notification update described above. No patient rows need to be rewritten.
4. In Supabase Edge Function secrets, set **`CRM_ALLOWED_ORIGINS`** to the actual CRM website origins. Use a comma-separated list with scheme and port where needed. Enter no path, trailing slash or wildcard. For example, a test setting could be `https://crm.example.invalid,http://localhost:5173`. Do not copy the example into production. Use only the approved HTTPS origins there. Missing configuration stops staff management by design.
5. Check the server-only environment for `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Keep privileged keys in the server environment. From the project root, deploy both functions to the intended Supabase project using its approved deployment process. Include the shared folder, each function’s deno.json and lockfile. For the CLI, after confirming the selected project, the two commands are shown below.
6. Build and publish the frontend with the existing public Supabase URL and public client key. Have staff close old CRM tabs and sign in again after the release. Cached copies of the earlier client cannot enforce the new interface rules.

```sh
supabase functions deploy admin-create-user
supabase functions deploy admin-user-management
```

Leave the older SQL scripts alone during an upgrade. In particular, rerunning the baseline schema or old permission, profile, assignment or notification repairs can replace the new protections. The separate historical foreign-key migration is unrelated to this security release. Account deletion is not required for setup.

## Starting an empty project

Run `supabase/schema.sql` once in the empty project, then complete steps 3–6 above before admitting staff. Create the first administrator through Supabase Authentication and add a matching active admin profile using the same UUID and a staff display name. Use the trusted project console for profile activation and deactivation. Keep staff self-registration disabled unless your organisation has a separate approved process. Create telecaller accounts from Manage Users.

## Running the web app

Use Node.js 24 LTS with npm. If you use nvm, the included .nvmrc selects the supported major version.

```sh
npm ci
npm run dev
```

The default development server binds locally. Without configuration, the workspace uses sample records. Preview changes live only in memory. To connect a test project, copy `.env.example` to `.env`, replace the placeholders with the test project URL and publishable key, then restart Vite. A legacy public anon key may be used instead. Use one public key setting. Never put a service-role key, secret key or administrator password in a VITE_ variable.

```sh
npm test
npm run build
npm run preview
```

Deploy only the built `dist/` contents for static hosting. The source includes Vercel configuration in `vercel.json` and Netlify rules in `public/_headers` and `public/_redirects`. Other hosts need equivalent HTTP response headers and SPA routing. Confirm HTTPS, redirects, HSTS and header settings with the host. Narrow the Supabase HTTPS and WSS origins to your specific project in both header configurations when its hostname is known. Keep the allowed Google Fonts endpoints or self-host the fonts first.

## Staff use

- Admins manage staff, record enquiries and assign leads. Telecallers can update the status of an assigned lead and record call outcomes. The server manages ownership, call history, callback dates and alerts.
- Under **Manage Users → Set up authenticator**, an admin can enrol their own authenticator using the private setup key and a six-digit code. Complete this in private. Never send the setup key or codes to another person. Enrolled admins must complete two-step verification. Prepare a secure account recovery process before rollout.
- The browser signs out after 15 minutes without activity. This can discard unsaved notes, so save calls promptly. A profile is rechecked on focus and every minute. The database checks current access on protected operations.
- The bell opens the current authorised lead. Alerts use generic text, including for older notifications. Old database messages stay intact. Callback alerts are generated when scheduled. This release does not add a future delivery service.
- The Dashboard uses each enquiry’s creation date. Daily Call Report uses assignment dates and current visit status. Reports uses call dates. Dates use India Standard Time. Set staff devices to Asia/Kolkata for local callback entry.
- Downloaded reports contain patient information. Store CSV exports only on approved devices. WhatsApp follow-up remains a staff-initiated external link.

See [SECURITY_PATCH.md](SECURITY_PATCH.md) for the verification commands, limitations and rollback procedure.
#   L M S - S r i  
 