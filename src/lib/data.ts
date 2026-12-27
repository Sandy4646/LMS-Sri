import { supabase } from "./supabase";
import type { InboxRow } from "./notificationList";
import type { Lead, Profile } from "../types";

export async function getMyProfile(userId: string): Promise<Profile | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from("profiles").select("id,full_name,role,is_active").eq("id", userId).maybeSingle();
  if (error) throw error;
  return data as Profile | null;
}

export async function getProfiles(): Promise<Profile[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  const allProfiles: Profile[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from("profiles").select("id,full_name,role,is_active")
      .eq("is_active", true).order("full_name").order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as Profile[];
    allProfiles.push(...page);
    if (page.length < pageSize) break;
  }
  return allProfiles; /* FIXED: retain all active team profiles when the table exceeds one API page. */
}

export async function getLeads(): Promise<Lead[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  const allLeads: Lead[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from("leads")
      .select("id,lead_code,patient_name,mobile,city,condition,source,status,priority,assigned_to,created_at,next_follow_up_at,notes")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as Lead[];
    allLeads.push(...page);
    if (page.length < pageSize) break;
  }
  return allLeads; /* FIXED: fetch every visible lead instead of silently stopping at the API row limit. */
}

export async function createLead(input: {
  patient_name: string; mobile: string; city: string; condition: string;
  source: string; priority: "low" | "medium" | "high"; notes: string;
}): Promise<void> {
  if (!supabase) throw new Error("Connect Supabase first.");
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw userError ?? new Error("Please sign in again.");
  const { error } = await supabase.from("leads").insert({
    condition: input.condition,
    source: input.source,
    priority: input.priority,
    patient_name: input.patient_name.trim(),
    mobile: input.mobile.replace(/\D/g, ""),
    city: input.city.trim() || null,
    notes: input.notes.trim() || null,
    created_by: user.id,
    status: "new",
  });
  if (error) throw error;
}

export async function assignLead(leadId: string, assignedTo: string | null): Promise<void> {
  if (!supabase) throw new Error("Connect Supabase first.");

  // The server checks the actor and the assignee, then commits the change,
  // history and notification together. No direct writes after an RPC error.
  const {error} = await supabase.rpc("assign_lead", {
    p_assigned_to: assignedTo,
    p_lead_id: leadId,
    p_reason: "Assigned from CRM workspace",
  });
  if (error) throw error;
}

export async function updateLead(id: string, status: Lead["status"]): Promise<void> {
  if (!supabase) throw new Error("Connect Supabase first.");
  // single() ensures that a zero-row save after reassignment is not reported as success.
  const { error } = await supabase.from("leads").update({status}).eq("id", id).select("id").single();
  if (error) throw error;
}

export async function getCallLogs(): Promise<any[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  const allCallLogs: any[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from("call_logs")
      .select("id,lead_id,employee_id,outcome,notes,follow_up_at,created_at")
      .order("created_at", { ascending: false }).order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    allCallLogs.push(...page);
    if (page.length < pageSize) break;
  }
  return allCallLogs; /* FIXED: daily reports include call records beyond the first API page. */
}

export async function logCall(input: {
  lead_id: string; outcome: string; notes: string; follow_up_at: string | null;
}): Promise<void> {
  if (!supabase) throw new Error("Connect Supabase first.");
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw userError ?? new Error("Please sign in again.");
  const { error } = await supabase.rpc("record_lead_call", {
    p_lead_id: input.lead_id,
    p_outcome: input.outcome,
    p_notes: input.notes.trim() || null,
    p_follow_up_at: input.follow_up_at,
  });
  if (error) throw error;
}


export async function getLeadAssignments(): Promise<any[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  const rows: any[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from("lead_assignments")
      .select("id,lead_id,assigned_to,assigned_by,assigned_at,reason")
      .order("assigned_at", { ascending: false }).order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? []; rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows; /* NEW: assignment history powers date-specific allocation reports. */
}

export async function getNotifications(userId: string, signal?: AbortSignal): Promise<InboxRow[]> {
  if (!supabase) return [];
  const query = supabase.from("notifications")
    .select("id,user_id,lead_id,title,due_at,read_at,created_at")
    .eq("user_id", userId).order("created_at", {ascending:false}).order("id", {ascending:false});
  if (signal) query.abortSignal(signal);
  const {data,error} = await query.limit(50);
  if (error) throw error;
  return data ?? [];
}

export async function markAllNotificationsRead(userId: string): Promise<void> { /* NEW */
  if (!supabase) throw new Error("Connect Supabase first.");
  const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", userId).is("read_at", null);
  if (error) throw error;
}

export async function markNotificationRead(id: string): Promise<void> {
  if (!supabase) throw new Error("Connect Supabase first.");
  const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}
