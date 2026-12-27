> Historical review of the earlier CRM. The current deployment steps and security results are in README.md and SECURITY_PATCH.md. Do not follow earlier migration directions below.

# Sri Bhaskara CRM update

## Changes in this update
- Added Today / Yesterday / Custom date controls to the dashboard.
- Dashboard cards now filter the visible dashboard lead table when clicked.
- Dashboard totals and lists use leads created on the selected IST calendar date.
- Added explicit unassigned detection for null, empty and '0' assignment values.
- Overdue callbacks exclude visited, treatment-started, appointment-confirmed and closed leads.
- Callback times and dashboard date labels render in Asia/Kolkata.
- Renamed the visible Yesterday's Report title to Daily Call Report without changing the existing route.

## Important reporting definitions
- Dashboard date scope is based on `leads.created_at`. Assigned/unassigned reflect the lead's current assignment state; they are not historical assignment counts.
- Daily Call Report remains based on `lead_assignments.assigned_at`, so it reports assignments made on the selected IST date.
- Booked/Pending visit classification uses the current lead status because the current schema does not store historical visit timestamps.

## Not changed
- Existing database schema, routes, API endpoints, IDs and function names.
- Existing notification triggers and notification UI. The current uploaded project has assignment and follow-up notification triggers, but it does not yet implement the complete admin + assignee update-notification matrix requested. This needs a separate additive SQL change and live Supabase verification.
- Assignment history persistence. Existing `lead_assignments` history is retained.

## Verification limitation
A full `npm ci` / production build could not be completed in this environment. Run `npm ci` then `npm run build` locally before deploying. Live Supabase/RLS and browser notification behaviour must be tested against your project.

## Notification completion in this update
- Added an additive SQL migration for assignment and lead-update notifications to active admins and the individually assigned telecaller.
- Reassignment uses the existing `lead_assignments` insert event; the previous assignment trigger is removed by the migration to prevent duplicate assignee alerts.
- Added Mark all as read and notification click-through to the existing lead detail route.
- Team-wide notifications are intentionally not implemented, per user decision. Only the individual assignee and admins receive these notifications.
- The existing follow-up notification trigger remains in place. Notifications for a callback are created when the follow-up call is logged/scheduled; a separate scheduled job for firing an alert exactly at the future due time is not added because pg_cron/Edge scheduler availability has not been established.
- Live trigger behaviour requires running `supabase/notification_admin_assignee_migration.sql` in Supabase and testing with real admin and telecaller accounts.

## Assignment notification troubleshooting fix

- Updated `assignLead()` to keep the existing `assign_lead` RPC as the primary path.
- If the RPC call fails (for example, a missing/stale RPC definition in an existing Supabase project), the client now attempts an RLS-protected fallback: read current owner, update `leads.assigned_to`/status, then insert `lead_assignments` with the signed-in admin as `assigned_by`.
- The fallback insert is important because the installed `sb_notify_assignment_insert` database trigger listens to `lead_assignments` INSERT and creates the assignee/admin notification rows.
- If either fallback operation fails, the UI receives an explicit error instead of silently reporting success.
- The fallback is not a replacement for the RPC's atomic transaction. If the lead update succeeds but assignment-history insertion fails, the error explicitly reports that partial state so it can be corrected.
- Existing routes, table names, schema, and RPC signature are unchanged.


## Assignment notification repair (22 Dec 2026)

- Screenshot evidence showed that `leads.assigned_to` changed for freshly assigned leads, while `public.lead_assignments` returned zero rows and `public.notifications` also returned zero rows.
- The React app calls `public.assign_lead(p_assigned_to, p_lead_id, p_reason)`. The installed database RPC therefore needs to write the assignment history row; otherwise the `AFTER INSERT` notification trigger on `lead_assignments` cannot execute.
- Added `supabase/assignment_notification_repair.sql`. It reinstalls the exact RPC signature used by the app, validates the admin and active telecaller, updates the lead, writes `lead_assignments` with `assigned_at` and `assigned_by`, and writes `lead_activities`. The existing assignment trigger then sends notifications to the new assignee and active admins.
- This is a database migration and has not been executed against the user's live Supabase project. Run it in Supabase SQL Editor before retesting.
- Verification queries are included below in the handoff instructions. A successful local build or live notification delivery is not claimed.
