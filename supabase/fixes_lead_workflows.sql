-- HISTORICAL MIGRATION. Superseded by security_hardening.sql. Do not run it after the security patch.
-- Sri Bhaskara CRM: safe workflow fixes for existing projects.
-- Run once in Supabase SQL Editor as project owner. Does not drop or rewrite patient data.

-- Explicit table privileges. RLS policies below continue to restrict row access.
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.leads to authenticated;
grant select, insert, update, delete on public.lead_assignments to authenticated;
grant select, insert, update, delete on public.call_logs to authenticated;
grant select, insert, update, delete on public.follow_ups to authenticated;
grant select, insert, update, delete on public.lead_activities to authenticated;
grant select, insert, update, delete on public.notifications to authenticated;
grant select, insert, update, delete on public.audit_logs to authenticated;

-- Keep helper functions callable by authenticated sessions when used by RLS.
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_assigned_to_user(uuid) to authenticated;

-- Atomic assignment: update the lead and write assignment history in one transaction.
create or replace function public.assign_lead(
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
      status = case when p_assigned_to is null then 'new'::public.lead_status else 'assigned'::public.lead_status end,
      updated_at = now()
  where id = p_lead_id;

  if v_old_owner is distinct from p_assigned_to then
    insert into public.lead_assignments(lead_id, assigned_to, assigned_by, reason)
    values (p_lead_id, p_assigned_to, v_actor, coalesce(nullif(trim(p_reason), ''), 'Assigned from CRM workspace'));

    insert into public.lead_activities(lead_id, actor_id, action, details)
    values (p_lead_id, v_actor, 'lead_assigned', jsonb_build_object('previous_owner', v_old_owner, 'new_owner', p_assigned_to));
  end if;
end;
$$;

revoke all on function public.assign_lead(uuid, uuid, text) from public, anon;
grant execute on function public.assign_lead(uuid, uuid, text) to authenticated;

-- Atomic call log + lead status/callback update. Prevents a saved call with stale lead status.
create or replace function public.record_lead_call(
  p_lead_id uuid,
  p_outcome text,
  p_notes text default null,
  p_follow_up_at timestamptz default null
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_employee uuid := auth.uid();
  v_status public.lead_status;
  v_call_id uuid;
begin
  if v_employee is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.leads
    where id = p_lead_id and (assigned_to = v_employee or public.is_admin())
    for update
  ) then
    raise exception 'Lead not found or not assigned to your account';
  end if;

  v_status := case
    when p_follow_up_at is not null then 'follow_up_scheduled'::public.lead_status
    when lower(p_outcome) = 'no answer' then 'no_answer'::public.lead_status
    when lower(p_outcome) in ('busy', 'switched off', 'not reachable') then 'not_reachable'::public.lead_status
    when lower(p_outcome) in ('call back requested', 'callback requested') then 'callback_requested'::public.lead_status
    when lower(p_outcome) = 'interested' then 'interested'::public.lead_status
    when lower(p_outcome) = 'not interested' then 'not_interested'::public.lead_status
    when lower(p_outcome) = 'appointment confirmed' then 'appointment_confirmed'::public.lead_status
    else 'call_attempted'::public.lead_status
  end;

  insert into public.call_logs(lead_id, employee_id, outcome, notes, follow_up_at)
  values (p_lead_id, v_employee, p_outcome, nullif(trim(p_notes), ''), p_follow_up_at)
  returning id into v_call_id;

  update public.leads
  set status = v_status,
      next_follow_up_at = p_follow_up_at,
      updated_at = now()
  where id = p_lead_id;

  insert into public.lead_activities(lead_id, actor_id, action, details)
  values (p_lead_id, v_employee, 'call_logged', jsonb_build_object('call_id', v_call_id, 'outcome', p_outcome, 'follow_up_at', p_follow_up_at));

  return v_call_id;
end;
$$;

grant execute on function public.assign_lead(uuid, uuid, text) to authenticated;
grant execute on function public.record_lead_call(uuid, text, text, timestamptz) to authenticated;

notify pgrst, 'reload schema';
