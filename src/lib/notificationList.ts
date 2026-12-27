import { alertText } from "./messages.ts";

export type InboxRow = {
  id: string;
  user_id: string;
  lead_id: string | null;
  title: string;
  created_at: string;
  read_at: string | null;
};
export type InboxItem = InboxRow & {body: string};

// A successful snapshot is authoritative, including when RLS hides a reassigned
// lead. Keep any INSERTs that arrived while the request was in flight.
export function inboxList(userId:string, rows:InboxRow[], current:InboxItem[]): InboxItem[] {
  const read = new Map(current.map(n => [n.id, n.read_at]));
  const byId = new Map<string, InboxItem>();
  for (const n of rows) {
    if (!n.id || n.user_id !== userId) continue;
    const read_at = n.read_at ?? read.get(n.id) ?? byId.get(n.id)?.read_at ?? null;
    byId.set(n.id, {id:n.id, user_id:userId, lead_id:n.lead_id, created_at:n.created_at,
      read_at, ...alertText(n.title)});
  }
  return [...byId.values()].sort((a,b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id)
  ).slice(0,50);
}

// Channel errors can contain URLs, tokens and subscription filters. Log only
// a known status and a short classification, never a message or payload.
export function reportInboxError(status:string, error?: unknown) {
  const message = error instanceof Error ? error.message : "";
  const reason = /RealtimeDisabledForConfiguration|publication/i.test(message) ? "publication"
    : /timeout|timed out/i.test(message) ? "timeout"
    : /unauthori[sz]ed|permission|jwt|token/i.test(message) ? "authorization"
    : /network|socket|offline|failed to fetch/i.test(message) ? "network" : "unknown";
  console.warn("[CRM notifications]", status, reason);
}
