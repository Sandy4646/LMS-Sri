-- HISTORICAL MIGRATION. Superseded by security_hardening.sql. Do not run it after the security patch.
-- Sri Bhaskara CRM repair migration
-- Run in Supabase SQL Editor as project owner. Safe for existing patient data.

-- 1) Ensure authenticated app users have schema/table access. RLS remains enforced.
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update on public.leads to authenticated;
grant select, insert on public.lead_assignments to authenticated;
grant select, insert on public.call_logs to authenticated;
grant select, insert, update on public.follow_ups to authenticated;
grant select, insert on public.lead_activities to authenticated;
grant select, insert, update on public.notifications to authenticated;
grant select, insert on public.audit_logs to authenticated;

-- 2) Recreate profile policies so a user can read their own profile,
-- while admins can read the team. Admin check uses SECURITY DEFINER helper.
alter table public.profiles enable row level security;
drop policy if exists "profiles read team" on public.profiles;
create policy "profiles read team" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists "admins manage profiles" on public.profiles;
create policy "admins manage profiles" on public.profiles
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 3) Exact RPC argument names used by the current React app.
drop function if exists public.assign_lead(uuid, uuid, text);
create function public.assign_lead(
  p_assigned_to uuid,
  p_lead_id uuid,
  p_reason text default null
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_old_owner uuid;
begin
  if v_actor is null then
    raise exception 'You must be signed in to assign leads.';
  end if;
  if not public.is_admin() then
    raise exception 'Only an active admin can assign leads.';
  end if;
  if p_assigned_to is not null and not exists (
    select 1 from public.profiles
    where id = p_assigned_to and role = 'telecaller' and is_active = true
  ) then
    raise exception 'Selected telecaller does not exist or is inactive.';
  end if;

  select assigned_to into v_old_owner
  from public.leads where id = p_lead_id for update;
  if not found then
    raise exception 'Lead not found.';
  end if;

  update public.leads
  set assigned_to = p_assigned_to,
      status = case when p_assigned_to is null
        then 'new'::public.lead_status
        else 'assigned'::public.lead_status end,
      updated_at = now()
  where id = p_lead_id;

  if v_old_owner is distinct from p_assigned_to then
    insert into public.lead_assignments(lead_id, assigned_to, assigned_by, reason)
    values (p_lead_id, p_assigned_to, v_actor, coalesce(nullif(trim(p_reason), ''), 'Assigned from CRM workspace'));
    insert into public.lead_activities(lead_id, actor_id, action, details)
    values (p_lead_id, v_actor, 'lead_assigned',
      jsonb_build_object('previous_owner', v_old_owner, 'new_owner', p_assigned_to));
  end if;
end;
$$;
revoke all on function public.assign_lead(uuid, uuid, text) from public, anon;
grant execute on function public.assign_lead(uuid, uuid, text) to authenticated;

-- Ensure the call logging RPC exists and is callable.
-- (The existing function body is retained if already installed.)
do $$ begin
  if to_regprocedure('public.record_lead_call(uuid,text,text,timestamp with time zone)') is not null then
    grant execute on function public.record_lead_call(uuid, text, text, timestamptz) to authenticated;
  end if;
end $$;

-- 4) Refresh PostgREST's function/schema cache so RPC discovery sees assign_lead.
notify pgrst, 'reload schema';
