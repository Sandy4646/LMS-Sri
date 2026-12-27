export type Role = "admin" | "telecaller";
export type LeadStatus =
  | "new" | "assigned" | "not_called" | "call_attempted" | "not_reachable"
  | "no_answer" | "callback_requested" | "follow_up_scheduled" | "interested"
  | "appointment_confirmed" | "visited" | "treatment_started" | "not_interested"
  | "invalid_number" | "closed";

export interface Profile {
  id: string;
  full_name: string;
  role: Role;
  is_active: boolean;
}
export interface Lead {
  id: string;
  lead_code: string;
  patient_name: string;
  mobile: string;
  city: string | null;
  condition: string | null;
  source: string;
  status: LeadStatus;
  priority: "low" | "medium" | "high";
  assigned_to: string | null;
  created_at: string;
  next_follow_up_at: string | null;
  notes: string | null;
}
export const statusLabels: Record<LeadStatus, string> = {
  new: "New lead", assigned: "Assigned", not_called: "Not called",
  call_attempted: "Call attempted", not_reachable: "Not reachable",
  no_answer: "No answer", callback_requested: "Callback requested",
  follow_up_scheduled: "Follow-up scheduled", interested: "Interested",
  appointment_confirmed: "Appointment confirmed", visited: "Visited hospital",
  treatment_started: "Treatment started", not_interested: "Not interested",
  invalid_number: "Invalid number", closed: "Closed"
};
