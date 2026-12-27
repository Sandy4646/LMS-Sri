-- Apply once as project owner after the CRM security migration, before both functions.
-- Each action reuses one counter per admin. This migration never edits CRM records.
begin;

create schema if not exists crm_internal;
revoke all on schema crm_internal from public, anon, authenticated;

create table if not exists crm_internal.admin_action_limits (
  actor_id uuid not null,
  action text not null,
  window_start timestamptz not null,
  hits integer not null check (hits > 0),
  primary key (actor_id, action)
);
alter table crm_internal.admin_action_limits enable row level security;
revoke all on table crm_internal.admin_action_limits from public, anon, authenticated;

-- Returns 0 when accepted, otherwise seconds left in the fixed one-minute window.
-- The primary key and single upsert serialize simultaneous requests across workers.
create or replace function public.consume_admin_action(p_actor_id uuid, p_action text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit integer := case p_action
    when 'list_users' then 30
    when 'create_user' then 10
    when 'update_password' then 10
    when 'delete_user' then 5
  end;
  v_now timestamptz := clock_timestamp();
  v_wait integer;
begin
  if v_limit is null or not exists (
    select 1 from public.profiles where id = p_actor_id and role = 'admin' and is_active
  ) then
    raise exception 'Action not permitted' using errcode = '42501';
  end if;

  insert into crm_internal.admin_action_limits as counter
    (actor_id, action, window_start, hits)
  values (p_actor_id, p_action, v_now, 1)
  on conflict (actor_id, action) do update set
    window_start = case when counter.window_start <= v_now - interval '1 minute'
      then v_now else counter.window_start end,
    hits = case when counter.window_start <= v_now - interval '1 minute'
      then 1 else counter.hits + 1 end
  where counter.hits < v_limit or counter.window_start <= v_now - interval '1 minute';

  if found then
    return 0;
  end if;

  select ceil(extract(epoch from (window_start + interval '1 minute' - v_now)))::integer
    into strict v_wait from crm_internal.admin_action_limits
    where actor_id = p_actor_id and action = p_action;
  return greatest(1, least(v_wait, 60));
end;
$$;

revoke all on function public.consume_admin_action(uuid, text) from public, anon, authenticated;
grant execute on function public.consume_admin_action(uuid, text) to service_role;
notify pgrst, 'reload schema';
commit;
