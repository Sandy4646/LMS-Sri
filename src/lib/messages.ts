import { adminErrorMessages, type AdminErrorCode } from "../../supabase/functions/_shared/admin-policy.ts";

// Only text defined in this bundle is eligible for display. Even a response from
// an older server can contain SQL details or a provider's raw exception.
export class UserNotice extends Error {}

export function messageFor(error: unknown, fallback: string) {
  if (error instanceof UserNotice) return error.message;
  const code = (error as {code?: unknown} | null)?.code;
  if (code === '42501') return 'Access denied. Refresh the workspace or contact your administrator.';
  if (code === '23514' || code === '22023') return 'Check the entered values and try again.';
  if (code === 'PGRST116') return 'This record is no longer available to you. Refresh the workspace.';
  if (code === 'PGRST202') return 'The CRM service needs an update. Contact your administrator.';
  return fallback;
}

export function staffError(payload: unknown) {
  const {code, request_id: id} = (payload || {}) as {code?: unknown; request_id?: unknown};
  const known = typeof code === "string" && Object.prototype.hasOwnProperty.call(adminErrorMessages, code);
  const message = known ? adminErrorMessages[code as AdminErrorCode] : adminErrorMessages.INTERNAL_ERROR;
  const reference = typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
    ? " Reference " + id : "";
  return new UserNotice(message + reference);
}

export function alertText(title: unknown) {
  switch (title) {
    case "New lead assigned": return { title, body: "Open your workspace to review the new assignment." };
    case "Lead unassigned":
    case "Lead assigned": return { title, body: "Open your workspace to review the assignment." };
    case "Follow-up scheduled": return { title, body: "Open Callbacks to check your schedule." };
    case "Your lead was updated":
    case "Lead updated": return { title, body: "Open your workspace to review the update." };
    default: return { title: "CRM notification", body: "Open your workspace to view this update." };
  }
}
