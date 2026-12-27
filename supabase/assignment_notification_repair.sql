-- HISTORICAL MIGRATION. Superseded by security_hardening.sql. Do not run it after the security patch.
-- Historical migration. For the current CRM, use security_hardening.sql instead.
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

notify pgrst, 'reload schema';
