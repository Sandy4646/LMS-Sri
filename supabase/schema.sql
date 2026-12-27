-- BASELINE ONLY for an empty database. Apply security_hardening.sql and admin_rate_limits.sql before enabling access.
-- Sri Bhaskara CRM schema
-- Run in Supabase SQL Editor using a project owner account.
create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('admin','telecaller');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.lead_status as enum (
    'new','assigned','not_called','call_attempted','not_reachable','no_answer',
    'callback_requested','follow_up_scheduled','interested','appointment_confirmed',
    'visited','treatment_started','not_interested','invalid_number','closed'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role public.app_role not null default 'telecaller',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  lead_code text generated always as ('SB-' || upper(substr(replace(id::text,'-',''),1,8))) stored unique,
  patient_name text not null,
  mobile text not null,
  city text,
  condition text,
  source text not null default 'Other',
  status public.lead_status not null default 'new',
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  assigned_to uuid references public.profiles(id) on delete set null,
  notes text,
  next_follow_up_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leads_assigned_to_idx on public.leads(assigned_to);
create index if not exists leads_status_idx on public.leads(status);
create index if not exists leads_followup_idx on public.leads(next_follow_up_at);
create index if not exists leads_created_at_idx on public.leads(created_at desc);

create table if not exists public.lead_assignments (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  assigned_by uuid references public.profiles(id) on delete set null,
  assigned_at timestamptz not null default now(),
  reason text
);
create index if not exists lead_assignments_lead_idx on public.lead_assignments(lead_id);

create table if not exists public.call_logs (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  employee_id uuid references public.profiles(id) on delete set null,
  outcome text not null,
  notes text,
  follow_up_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists call_logs_lead_idx on public.call_logs(lead_id,created_at desc);

create table if not exists public.follow_ups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','completed','cancelled')),
  notes text,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists follow_ups_due_idx on public.follow_ups(due_at) where status='pending';

create table if not exists public.lead_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists lead_activities_lead_idx on public.lead_activities(lead_id,created_at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete cascade,
  title text not null,
  body text,
  due_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Helper functions: SECURITY DEFINER avoids recursive RLS checks on profiles.
create or replace function public.current_user_role()
returns public.app_role language sql stable security definer set search_path=public
as $$ select role from public.profiles where id=auth.uid() and is_active=true $$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path=public
as $$ select coalesce(public.current_user_role()='admin',false) $$;

create or replace function public.is_assigned_to_user(target uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select target=auth.uid() $$;

alter table public.profiles enable row level security;
alter table public.leads enable row level security;
alter table public.lead_assignments enable row level security;
alter table public.call_logs enable row level security;
alter table public.follow_ups enable row level security;
alter table public.lead_activities enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "profiles read team" on public.profiles;
create policy "profiles read team" on public.profiles for select to authenticated
using (public.is_admin() or id=auth.uid());
drop policy if exists "admins manage profiles" on public.profiles;
create policy "admins manage profiles" on public.profiles for all to authenticated
using (public.is_admin()) with check (public.is_admin());

drop policy if exists "leads read own or admin" on public.leads;
create policy "leads read own or admin" on public.leads for select to authenticated
using (public.is_admin() or assigned_to=auth.uid());
drop policy if exists "admins insert leads" on public.leads;
create policy "admins insert leads" on public.leads for insert to authenticated
with check (public.is_admin());
drop policy if exists "assigned update lead" on public.leads;
create policy "assigned update lead" on public.leads for update to authenticated
using (public.is_admin() or assigned_to=auth.uid())
with check (public.is_admin() or assigned_to=auth.uid());

drop policy if exists "assignment history read" on public.lead_assignments;
create policy "assignment history read" on public.lead_assignments for select to authenticated
using (public.is_admin() or exists(select 1 from public.leads l where l.id=lead_id and l.assigned_to=auth.uid()));
drop policy if exists "admin assignment history insert" on public.lead_assignments;
create policy "admin assignment history insert" on public.lead_assignments for insert to authenticated
with check (public.is_admin());

drop policy if exists "call logs read own leads" on public.call_logs;
create policy "call logs read own leads" on public.call_logs for select to authenticated
using (public.is_admin() or exists(select 1 from public.leads l where l.id=lead_id and l.assigned_to=auth.uid()));
drop policy if exists "call logs insert own leads" on public.call_logs;
create policy "call logs insert own leads" on public.call_logs for insert to authenticated
with check (employee_id=auth.uid() and (public.is_admin() or exists(select 1 from public.leads l where l.id=lead_id and l.assigned_to=auth.uid())));

drop policy if exists "followups read own" on public.follow_ups;
create policy "followups read own" on public.follow_ups for select to authenticated
using (public.is_admin() or assigned_to=auth.uid());
drop policy if exists "followups manage own" on public.follow_ups;
create policy "followups manage own" on public.follow_ups for all to authenticated
using (public.is_admin() or assigned_to=auth.uid())
with check (public.is_admin() or assigned_to=auth.uid());

drop policy if exists "activities read own leads" on public.lead_activities;
create policy "activities read own leads" on public.lead_activities for select to authenticated
using (public.is_admin() or exists(select 1 from public.leads l where l.id=lead_id and l.assigned_to=auth.uid()));
drop policy if exists "activities insert own leads" on public.lead_activities;
create policy "activities insert own leads" on public.lead_activities for insert to authenticated
with check (public.is_admin() or exists(select 1 from public.leads l where l.id=lead_id and l.assigned_to=auth.uid()));

drop policy if exists "notifications own" on public.notifications;
create policy "notifications own" on public.notifications for all to authenticated
using (user_id=auth.uid() or public.is_admin())
with check (user_id=auth.uid() or public.is_admin());

drop policy if exists "audit admin only" on public.audit_logs;
create policy "audit admin only" on public.audit_logs for select to authenticated using (public.is_admin());
drop policy if exists "audit insert actor" on public.audit_logs;
create policy "audit insert actor" on public.audit_logs for insert to authenticated with check (actor_id=auth.uid());

-- Update timestamp trigger.
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;
drop trigger if exists set_leads_updated_at on public.leads;
create trigger set_leads_updated_at before update on public.leads for each row execute function public.set_updated_at();

-- Create profile rows manually after creating auth users. Example:
-- insert into public.profiles(id,full_name,role)
-- values ('AUTH_USER_UUID','Admin','admin');
-- Add telecaller profiles similarly with role='telecaller'.

-- Important: this starter schema restricts lead creation and assignment to admins.
-- Use an Edge Function / secure server-side RPC for assignment history + lead update
-- in one transaction before production rollout.
