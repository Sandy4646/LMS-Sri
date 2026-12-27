-- Safe user deletion support for Sri Bhaskara CRM.
-- Keeps CRM records but clears references to a deleted profile.
-- Run this once in Supabase SQL Editor before using Delete in Manage Users.

begin;

alter table public.call_logs alter column employee_id drop not null;
alter table public.follow_ups alter column assigned_to drop not null;

alter table public.leads drop constraint if exists leads_assigned_to_fkey;
alter table public.leads add constraint leads_assigned_to_fkey
  foreign key (assigned_to) references public.profiles(id) on delete set null;

alter table public.leads drop constraint if exists leads_created_by_fkey;
alter table public.leads add constraint leads_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null;

alter table public.lead_assignments drop constraint if exists lead_assignments_assigned_to_fkey;
alter table public.lead_assignments add constraint lead_assignments_assigned_to_fkey
  foreign key (assigned_to) references public.profiles(id) on delete set null;

alter table public.lead_assignments drop constraint if exists lead_assignments_assigned_by_fkey;
alter table public.lead_assignments add constraint lead_assignments_assigned_by_fkey
  foreign key (assigned_by) references public.profiles(id) on delete set null;

alter table public.call_logs drop constraint if exists call_logs_employee_id_fkey;
alter table public.call_logs add constraint call_logs_employee_id_fkey
  foreign key (employee_id) references public.profiles(id) on delete set null;

alter table public.follow_ups drop constraint if exists follow_ups_assigned_to_fkey;
alter table public.follow_ups add constraint follow_ups_assigned_to_fkey
  foreign key (assigned_to) references public.profiles(id) on delete set null;

alter table public.lead_activities drop constraint if exists lead_activities_actor_id_fkey;
alter table public.lead_activities add constraint lead_activities_actor_id_fkey
  foreign key (actor_id) references public.profiles(id) on delete set null;

alter table public.audit_logs drop constraint if exists audit_logs_actor_id_fkey;
alter table public.audit_logs add constraint audit_logs_actor_id_fkey
  foreign key (actor_id) references public.profiles(id) on delete set null;

-- Notifications retain their existing ON DELETE CASCADE behavior.
commit;
