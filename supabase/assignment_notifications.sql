-- Assignment notification repair for Sri Bhaskara CRM. Run as project owner.
-- Requires the CRM security release. First run diagnostics/Check_Assignment_Notifications.sql.
-- Run this migration after security_hardening.sql. It is rerunnable.
-- It does not replay earlier events or modify existing lead / notification rows.
begin;

-- Never drop a different overload or change publication-wide options silently.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname='public' and p.proname='assign_lead' and p.prokind='f'
        and (p.oid is distinct from to_regprocedure('public.assign_lead(uuid,uuid,text)')::oid
             or p.proargnames[1:3] is distinct from array['p_assigned_to','p_lead_id','p_reason']
             or p.prorettype <> 'void'::regtype)) then
    raise exception 'Unexpected assign_lead overload or argument names. Review check 1 before migrating.';
  end if;
  if exists (select 1 from pg_publication where pubname='supabase_realtime' and not pubinsert) then
    raise exception 'Realtime publication excludes INSERT. Review publication settings with its owner first.';
  end if;
  if exists (select 1 from pg_publication_tables t
       where t.pubname='supabase_realtime' and t.schemaname='public' and t.tablename='notifications'
       and (to_jsonb(t)->>'rowfilter' is not null or
            (to_jsonb(t)->'attnames' is not null and not ((to_jsonb(t)->'attnames')
               ?& array['user_id','lead_id','title','id','created_at','read_at'])))) then
    raise exception 'Custom Realtime filter or column restrictions. Review check 5 with the owner first.';
  end if;
end $$;

-- Same transaction and validation as security_hardening.sql. An unchanged
-- owner is intentionally a no-op. A failure in history or alerts rolls back.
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

-- Save only generic alerts. Patient details stay in the lead, under RLS.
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


-- Only replace the CRM's known assignment triggers. Leave unrelated triggers alone.
drop trigger if exists notify_on_lead_assignment on public.lead_assignments;
drop trigger if exists sb_notify_assignment_insert on public.lead_assignments;
do $$
declare duplicate_name name;
begin
  for duplicate_name in
    select t.tgname from pg_trigger t
    where t.tgrelid='public.lead_assignments'::regclass and not t.tgisinternal
      and (t.tgtype & 4) <> 0 and t.tgenabled in ('O','A')
      and t.tgfoid in (to_regprocedure('public.notify_lead_assignment()'),
                       to_regprocedure('public.sb_notify_assignment()'))
  loop
    execute format('alter table public.lead_assignments disable trigger %I', duplicate_name);
  end loop;
end $$;
create trigger sb_notify_assignment_insert after insert on public.lead_assignments
  for each row execute function public.sb_notify_assignment();
revoke all on function public.sb_notify_assignment() from public, anon, authenticated;

-- Keep per-user delivery and check current lead access. Retain any stricter policies.
alter table public.notifications enable row level security;
grant select on public.notifications to authenticated;
grant update(read_at) on public.notifications to authenticated;
drop policy if exists "notifications own" on public.notifications;
create policy "notifications own" on public.notifications for all to authenticated
  using (user_id=(select auth.uid()) and (select public.current_user_role()) is not null
    and (lead_id is null or exists(select 1 from public.leads l where l.id=notifications.lead_id)))
  with check (user_id=(select auth.uid()) and (select public.current_user_role()) is not null);
create index if not exists sb_notifications_inbox_idx
  on public.notifications (user_id, created_at desc, id desc);

do $$
begin
  if not exists (select 1 from pg_publication where pubname='supabase_realtime') then
    create publication supabase_realtime for table public.notifications;
  elsif not exists (select 1 from pg_publication_tables where pubname='supabase_realtime'
                  and schemaname='public' and tablename='notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
