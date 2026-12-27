> Historical review of the earlier CRM. The current deployment steps and security results are in README.md and SECURITY_PATCH.md. Do not follow earlier migration directions below.

# Sri Bhaskara CRM – QA review

Review basis: uploaded project ZIP dated 22-12-2026. This is a source-code review plus static checks. No live Supabase session, deployed site, or cross-browser test farm was available, so live authentication/network/browser scenarios are not certified.

## Issue summary

| ID | Area | Severity | Status |
|---|---|---:|---|
| QA-01 | Telecaller lead status update | High | Fixed in `src/App.tsx` |
| QA-02 | Lead reassignment / unassign | Medium | Fixed in `src/App.tsx` |
| QA-03 | New-lead modal cancel | Low | Fixed in `src/App.tsx` |
| QA-04 | CSV formula injection | High | Fixed in `src/App.tsx` |
| QA-05 | Supabase result pagination | Medium | Fixed in `src/lib/data.ts` and `admin-user-management` Edge Function |
| QA-06 | Login network failure handling | Medium | Fixed in `src/App.tsx` |
| QA-07 | Inactive telecaller access | High | **Pending approval** – RLS checks assignment ownership without checking `profiles.is_active` |
| QA-08 | Admin-only client routes | Medium | Review risk – sidebar hides routes, but React routes are not role-gated; sensitive operations remain protected by Edge Function/RPC checks and RLS |
| QA-09 | Session storage | Medium | Recommendation only – browser Supabase client persists session in browser storage; no HttpOnly cookie-based BFF is implemented |
| QA-10 | Rate limiting | Medium | Recommendation only – no app-specific rate limiter in admin Edge Functions; Supabase Auth limits were not verifiable here |
| QA-11 | Dark mode | Low | No dark-mode implementation or theme toggle; current UI is light-only |
| QA-12 | Duplicate / very long form values | Low | No business rule for duplicate mobile leads or maximum text lengths is defined; no uniqueness/length rules were added |

## Fix details

### QA-01 – Telecaller cannot save lead status
`LeadDetail.save()` always sent `assigned_to`, including for telecallers. The parent update handler interpreted that property as an assignment change and called `assign_lead`, which is admin-only. The save handler now sends `assigned_to` only for admins; telecallers send only `status`.

### QA-02 – Unassign action did nothing
The assignment table offered an “Unassigned” option, but the save handler returned early whenever the selected owner was empty. The guard now allows an empty owner when the lead currently has an assignee, so the existing unassign option reaches the existing RPC.

### QA-03 – Cancel could leave the CRM page
The create-lead modal's Cancel button used `history.back()`, which could navigate away from the CRM when the user opened `/leads` directly. It now closes the modal using the existing local state callback.

### QA-04 – CSV formula injection
Patient-entered names, notes, cities and other CSV values could be interpreted as spreadsheet formulas when opened in Excel. CSV cells now prefix values beginning with formula-trigger characters (including after whitespace) with an apostrophe and retain quote escaping. The object URL is revoked after the browser has had time to start the download.

### QA-05 – API row limit
Lead, profile and call-log queries previously requested one result set without pagination. Supabase/PostgREST projects commonly cap returned rows, so large datasets could silently disappear from dashboards and reports. These queries now page in batches of 1,000. The admin user-list Edge Function also pages both profile and Auth-user results.

### QA-06 – Login network errors
A thrown network exception could bypass `setBusy(false)`, leaving the sign-in button permanently disabled. The request is now wrapped in `try/catch/finally` and the email is trimmed before sign-in.

## Checks completed
- TypeScript project build (`tsc -b`): **PASS** after changes.
- CSS parse using PostCSS: **PASS**.
- Both user-management Edge Functions check the caller's active admin profile server-side.
- Lead assignment RPC checks admin role server-side.
- Call logging RPC checks authenticated user and assigned-lead ownership; see QA-07 for inactive-account gap.
- No service-role key was found in browser source. Service-role access is read from Edge Function environment variables only.
- Uploaded `.env` contained only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; no service-role key. `.env` was not tracked in Git history and is excluded from this package.
- React renders user-entered text as text nodes; no raw HTML injection pattern was found in the reviewed UI.
- No dynamic SQL string construction was found in the reviewed SQL/RPC code.

## Checks not completed
- Full Vite production build could not complete in this Linux review environment because the ZIP's included `node_modules` lacked the Linux Rollup optional binary (`@rollup/rollup-linux-x64-gnu`). TypeScript compilation passed. The lockfile contains the optional dependency; a clean `npm ci` on the target platform should install the matching binary.
- Live login/logout, expired token, Supabase network failures, Edge Function requests, database RLS behaviour and account deletion were not exercised against the live Supabase project.
- Chrome, Firefox, Safari and Edge were not run as interactive browser sessions. Responsive breakpoints and focus/reduced-motion CSS were reviewed statically only.
- No automated test or lint script is defined in `package.json`.

## Pending security decision
The schema policies for leads, calls, follow-ups and activities allow an authenticated user to access rows assigned to `auth.uid()` without requiring `profiles.is_active = true`. `current_user_role()` already checks active profiles, but these direct ownership predicates bypass that check for inactive telecallers. A safe fix requires updating the RLS policies and `record_lead_call` RPC, and optionally showing an account-disabled screen in the app. This changes what inactive accounts can access, so it has not been applied pending owner approval.

## Regression checklist
1. Run `npm ci`, then `npm run build` on the target platform.
2. Sign in as admin, refresh, open a second tab, and sign out; verify session state follows Supabase Auth.
3. Create a telecaller; verify duplicate email returns a friendly error and no orphan profile is left.
4. Sign in as telecaller; open an assigned lead, change status, and save; verify the status persists.
5. Log a call with and without a callback; verify call log and lead status/callback.
6. As admin, assign a new lead, reassign it, then select Unassigned and save; verify owner is cleared.
7. Create a lead with a whitespace-only name and verify it is rejected; test a valid Indian mobile number.
8. Cancel the new-lead modal after opening `/leads` directly; verify the route does not change.
9. Export a daily report containing a test value beginning with `=`, `+`, `-` or `@`; verify Excel treats it as text.
10. Test datasets exceeding 1,000 leads/calls/users to confirm all pages are loaded.
11. Reset a password with a valid strong password and verify sign-in; test mismatch and weak password rejection.
12. Attempt to delete the currently signed-in admin; verify it is blocked. Delete a test telecaller only after confirming the FK migration has been applied.
13. Test 360px mobile, tablet, and desktop widths; keyboard focus, modal close, and empty states.
14. Review Supabase logs and browser Network/Console for 401/403/404/500 responses during live testing.
