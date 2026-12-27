-- Apply once as the project owner after schema.sql (new installations) or
-- after the existing CRM migrations. Safe to apply again. No data backfill.
-- Do not apply the historical workflow scripts after this migration.
begin;

-- 01. Keep the single self-profile lookup available to explain a disabled account.
-- Require active staff for all patient data, even when a legacy permissive policy
-- would otherwise accept the assignment. These helpers run as the table owner.
create or replace function public.current_user_role()
returns public.app_role language sql stable security definer set search_path = ''
as $$
  -- An enrolled admin must complete the TOTP challenge before patient access.
  -- The separate self-profile read below still works during that challenge.
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active
    and (p.role <> 'admin' or auth.jwt() ->> 'aal' = 'aal2' or not exists (
      select 1 from auth.mfa_factors f
      where f.user_id = p.id and f.status = 'verified' and f.factor_type = 'totp'
    ))
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(public.current_user_role() = 'admin', false) $$;

create or replace function public.is_assigned_to_user(target uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select public.current_user_role() is not null and target = auth.uid() $$;

revoke execute on function public.current_user_role(), public.is_admin(),
  public.is_assigned_to_user(uuid) from public, anon;
grant execute on function public.current_user_role(), public.is_admin(),
  public.is_assigned_to_user(uuid) to authenticated;

alter table public.profiles enable row level security;
drop policy if exists "profiles read team" on public.profiles;
create policy "profiles read team" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

-- Restrictive policies are ANDed with the original row ownership policies.
-- The table list is fixed and contains no request data.
do $$
declare
  tab text;
begin
  foreach tab in array array['leads', 'lead_assignments', 'call_logs',
    'follow_ups', 'lead_activities', 'notifications', 'audit_logs']
  loop
    execute format('alter table public.%I enable row level security', tab);
    execute format('drop policy if exists sb_require_active on public.%I', tab);
    execute format('create policy sb_require_active on public.%I as restrictive
      for all to authenticated using ((select public.current_user_role()) is not null)
      with check ((select public.current_user_role()) is not null)', tab);
  end loop;
end $$;

-- Keep follow-ups and old notification text private after reassignment.
-- The subqueries also enforce the current lead's visibility through leads RLS.
drop policy if exists "followups manage own" on public.follow_ups;
drop policy if exists "followups read own" on public.follow_ups;
create policy "followups read own" on public.follow_ups for select to authenticated
  using ((select public.is_admin()) or
    (assigned_to = (select auth.uid()) and exists (
      select 1 from public.leads l where l.id = follow_ups.lead_id
    )));

drop policy if exists "notifications own" on public.notifications;
create policy "notifications own" on public.notifications for all to authenticated
  using (user_id = (select auth.uid()) and (
    lead_id is null or exists (select 1 from public.leads l where l.id = notifications.lead_id)
  ))
  with check (user_id = (select auth.uid()));

-- 02. Browser privileges match the actual forms. Privileged writes go through
-- the checked functions below or the staff-management Edge Functions.
revoke all on table public.profiles, public.leads, public.lead_assignments,
  public.call_logs, public.follow_ups, public.lead_activities, public.notifications,
  public.audit_logs from public, anon, authenticated;
grant usage on schema public to authenticated, service_role;
grant select, insert on public.profiles to service_role;
grant select on table public.profiles, public.leads, public.lead_assignments,
  public.call_logs, public.follow_ups, public.lead_activities, public.notifications,
  public.audit_logs to authenticated;
grant insert (patient_name, mobile, city, condition, source, priority, notes,
              created_by, status) on public.leads to authenticated;
grant update (status) on public.leads to authenticated;
grant update (read_at) on public.notifications to authenticated;

drop policy if exists "admins insert leads" on public.leads;
create policy "admins insert leads" on public.leads for insert to authenticated
  with check ((select public.is_admin()) and created_by = (select auth.uid())
              and assigned_to is null and status = 'new');

drop policy if exists "admins manage profiles" on public.profiles;
drop policy if exists "admin assignment history insert" on public.lead_assignments;
drop policy if exists "call logs insert own leads" on public.call_logs;
drop policy if exists "activities insert own leads" on public.lead_activities;
drop policy if exists "audit insert actor" on public.audit_logs;

-- 03. Only this operation can change the owner from the CRM. History, the
-- assignment alert and the activity record commit together with the lead.
create or replace function public.assign_lead(
  p_assigned_to uuid,
  p_lead_id uuid,
  p_reason text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_old_owner uuid;
begin
  if v_actor is null or not public.is_admin() then
    raise exception 'Active administrator required.' using errcode = '42501';
  end if;
  if p_assigned_to is not null then
    perform 1 from public.profiles
      where id = p_assigned_to and role = 'telecaller' and is_active for share;
    if not found then
      raise exception 'Select an active telecaller.' using errcode = '22023';
    end if;
  end if;
  if char_length(p_reason) > 500 then
    raise exception 'Assignment reason is too long.' using errcode = '22023';
  end if;

  select assigned_to into v_old_owner from public.leads
    where id = p_lead_id for update;
  if not found then
    raise exception 'Lead unavailable.' using errcode = '22023';
  end if;
  if v_old_owner is not distinct from p_assigned_to then
    return;
  end if;

  update public.leads
    set assigned_to = p_assigned_to,
        status = case when p_assigned_to is null then 'new'::public.lead_status
                      else 'assigned'::public.lead_status end,
        updated_at = now()
    where id = p_lead_id;
  insert into public.lead_assignments(lead_id, assigned_to, assigned_by, assigned_at, reason)
    values (p_lead_id, p_assigned_to, v_actor, now(),
            coalesce(nullif(trim(p_reason), ''), 'Assigned from CRM workspace'));
  insert into public.lead_activities(lead_id, actor_id, action, details)
    values (p_lead_id, v_actor, 'lead_assigned',
            jsonb_build_object('previous_owner', v_old_owner, 'new_owner', p_assigned_to));
end;
$$;

revoke all on function public.assign_lead(uuid, uuid, text) from public, anon;
grant execute on function public.assign_lead(uuid, uuid, text) to authenticated;

-- 04. Save only generic alerts. Patient details stay in the lead, under RLS.
create or replace function public.sb_notify_assignment()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.notifications(user_id, lead_id, title, body, created_at)
    select p.id, new.lead_id,
      case when p.role = 'telecaller' then 'New lead assigned'
           when new.assigned_to is null then 'Lead unassigned' else 'Lead assigned' end,
      'Open the CRM to review this assignment.', coalesce(new.assigned_at, now())
    from public.profiles p
    where p.is_active and (p.role = 'admin' or p.id = new.assigned_to);
  return new;
end;
$$;

drop trigger if exists notify_on_lead_assignment on public.lead_assignments;
drop trigger if exists sb_notify_assignment_insert on public.lead_assignments;
create trigger sb_notify_assignment_insert after insert on public.lead_assignments
  for each row execute function public.sb_notify_assignment();

create or replace function public.sb_notify_lead_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.assigned_to is distinct from old.assigned_to
     or (new.status, new.next_follow_up_at, new.notes, new.priority) is not distinct from
        (old.status, old.next_follow_up_at, old.notes, old.priority) then
    return new;
  end if;
  insert into public.notifications(user_id, lead_id, title, body)
    select p.id, new.id,
      case when p.role = 'admin' then 'Lead updated' else 'Your lead was updated' end,
      'Open the CRM to review the update.'
    from public.profiles p
    where p.is_active and (p.role = 'admin' or
          (p.id = new.assigned_to and p.id is distinct from auth.uid()));
  return new;
end;
$$;

drop trigger if exists sb_notify_lead_update on public.leads;
create trigger sb_notify_lead_update
  after update of status, next_follow_up_at, notes, priority, assigned_to on public.leads
  for each row execute function public.sb_notify_lead_update();

create or replace function public.notify_scheduled_followup()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.follow_up_at is not null then
    insert into public.notifications(user_id, lead_id, title, body, due_at)
      select p.id, new.lead_id, 'Follow-up scheduled',
             'Open the CRM to review your callback.', new.follow_up_at
      from public.leads l join public.profiles p on p.id = l.assigned_to
      where l.id = new.lead_id and p.is_active;
  end if;
  return new;
end;
$$;

drop trigger if exists notify_on_followup_call on public.call_logs;
create trigger notify_on_followup_call after insert on public.call_logs
  for each row execute function public.notify_scheduled_followup();

revoke all on function public.sb_notify_assignment(), public.sb_notify_lead_update(),
  public.notify_scheduled_followup() from public, anon, authenticated;

-- A local PostgreSQL test database may not have a Realtime publication.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime'
             and not puballtables)
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                    and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- 08. Validate newly entered fields. Avoid changing old rows or blocking a
-- status, assignment or callback update because of unrelated historical text.
create or replace function public.sb_validate_profile_name()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.full_name := regexp_replace(new.full_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if new.full_name is null or char_length(new.full_name) not between 1 and 120 then
    raise exception 'Enter a staff name of up to 120 characters.' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists sb_validate_profile_name on public.profiles;
create trigger sb_validate_profile_name before insert or update of full_name on public.profiles
  for each row execute function public.sb_validate_profile_name();

create or replace function public.sb_validate_lead()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.patient_name := regexp_replace(new.patient_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if new.patient_name is null or char_length(new.patient_name) not between 1 and 120
     or new.mobile is null or new.mobile !~ '^[6-9][0-9]{9}$'
     or char_length(new.city) > 120 or char_length(new.condition) > 120
     or new.source is null or new.source !~ '[^[:space:]]' or char_length(new.source) > 80
     or char_length(new.notes) > 4000 then
    raise exception 'Check the lead name, mobile number and field lengths.' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists sb_validate_lead on public.leads;
create trigger sb_validate_lead
  before insert or update of patient_name, mobile, city, condition, source, notes on public.leads
  for each row execute function public.sb_validate_lead();

revoke all on function public.sb_validate_profile_name(), public.sb_validate_lead()
  from public, anon, authenticated;

-- A caller can save a call, but cannot directly edit callback fields, create
-- arbitrary activity, or write call logs for other people. Check membership
-- explicitly here because this procedure executes as the table owner.
create or replace function public.record_lead_call(
  p_lead_id uuid,
  p_outcome text,
  p_notes text default null,
  p_follow_up_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_employee uuid := auth.uid();
  v_role public.app_role := public.current_user_role();
  v_status public.lead_status;
  v_call_id uuid;
  v_outcome text := trim(p_outcome);
begin
  if v_employee is null or v_role is null then
    raise exception 'Active staff account required.' using errcode = '42501';
  end if;
  perform 1 from public.leads
    where id = p_lead_id and (v_role = 'admin' or assigned_to = v_employee) for update;
  if not found then
    raise exception 'Lead unavailable.' using errcode = '42501';
  end if;
  if v_outcome is null or lower(v_outcome) not in (
    'patient answered', 'no answer', 'busy', 'switched off', 'not reachable',
    'call back requested', 'callback requested', 'interested', 'not interested',
    'appointment confirmed'
  ) or char_length(p_notes) > 4000 or not isfinite(p_follow_up_at) then
    raise exception 'Check the call outcome, notes and callback time.' using errcode = '22023';
  end if;

  v_status := case
    when p_follow_up_at is not null then 'follow_up_scheduled'::public.lead_status
    when lower(v_outcome) = 'no answer' then 'no_answer'::public.lead_status
    when lower(v_outcome) in ('busy', 'switched off', 'not reachable') then 'not_reachable'::public.lead_status
    when lower(v_outcome) in ('call back requested', 'callback requested') then 'callback_requested'::public.lead_status
    when lower(v_outcome) = 'interested' then 'interested'::public.lead_status
    when lower(v_outcome) = 'not interested' then 'not_interested'::public.lead_status
    when lower(v_outcome) = 'appointment confirmed' then 'appointment_confirmed'::public.lead_status
    else 'call_attempted'::public.lead_status
  end;

  insert into public.call_logs(lead_id, employee_id, outcome, notes, follow_up_at)
    values (p_lead_id, v_employee, v_outcome, nullif(trim(p_notes), ''), p_follow_up_at)
    returning id into v_call_id;
  update public.leads set status = v_status, next_follow_up_at = p_follow_up_at, updated_at = now()
    where id = p_lead_id;
  insert into public.lead_activities(lead_id, actor_id, action, details)
    values (p_lead_id, v_employee, 'call_logged',
            jsonb_build_object('call_id', v_call_id, 'outcome', v_outcome, 'follow_up_at', p_follow_up_at));
  return v_call_id;
end;
$$;

revoke all on function public.record_lead_call(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.record_lead_call(uuid, text, text, timestamptz) to authenticated;

notify pgrst, 'reload schema';
commit;
