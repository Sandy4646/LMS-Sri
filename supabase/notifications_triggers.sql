-- HISTORICAL MIGRATION. Superseded by security_hardening.sql. Do not run it after the security patch.
-- Historical migration. For the current CRM, use security_hardening.sql instead.
create or replace function public.notify_lead_assignment()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.notifications(user_id, lead_id, title, body, due_at)
    select p.id, new.lead_id, 'New lead assigned',
           'Open the CRM to review this assignment.', new.assigned_at
    from public.profiles p where p.id = new.assigned_to and p.is_active;
  return new;
end;
$$;
drop trigger if exists notify_on_lead_assignment on public.lead_assignments;
create trigger notify_on_lead_assignment after insert on public.lead_assignments
  for each row execute function public.notify_lead_assignment();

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
