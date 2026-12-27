-- Sri Bhaskara CRM | Read-only assignment notification diagnosis
-- Run the whole file as project owner in the Supabase SQL Editor.
-- Leave the three strings below empty for configuration checks only. For a
-- real check, use an EXISTING synthetic test lead, its test telecaller and
-- a timestamp just BEFORE a known ownership change (include the UTC offset).
-- Re-selecting an unchanged owner intentionally creates no assignment.
-- No call to assign_lead, writes to CRM tables, or changes to grants or policies.
-- Results are for the owner. Keep function definitions and policies private.
-- All role and claim settings expire with the transaction. If the editor stops
-- on an error, issue ROLLBACK before doing anything else in that session.

begin transaction isolation level repeatable read, read only;
set local statement_timeout = '20s';
set local time zone 'UTC';

do $inputs$
begin
  -- Edit ONLY these three empty strings. Use UUIDs, not names or lead codes.
  perform set_config('sb_check.lead',   '', true); -- test lead UUID
  perform set_config('sb_check.caller', '', true); -- test telecaller UUID
  perform set_config('sb_check.since',  '', true); -- e.g. 2026-12-26T09:45:00+05:30
end $inputs$;

-- Compare the owner-visible rows with the same event as the test caller below.
-- Output uses "test caller", "other" or "unassigned" to avoid revealing staff IDs.
-- Exact timestamps follow this project's trigger, which uses NEW.assigned_at.
-- A custom trigger may use different titles or times. Historical admin counts
-- can differ if admins were added or deactivated since the assignment.
do $owner$
declare
  lead uuid;
  caller uuid;
  start_at timestamptz;
  owner_id uuid;
  caller_active boolean;
  latest_at timestamptz;
  caller_at timestamptz;
  latest_rows bigint;
  caller_events bigint;
  same_time_events bigint;
  owner_state text;
  latest_recipient text;
  alert_count bigint;
  exact_count bigint;
  admin_alerts bigint;
  admin_recipients bigint;
  admins_now bigint;
  status text;
begin
  perform set_config('sb_check.ready','no',true);
  perform set_config('sb_check.event_at','',true);
  lead := nullif(btrim(current_setting('sb_check.lead')), '')::uuid;
  caller := nullif(btrim(current_setting('sb_check.caller')), '')::uuid;
  start_at := nullif(btrim(current_setting('sb_check.since')), '')::timestamptz;
  if lead is null or caller is null or start_at is null then
    perform set_config('sb_check.event','{"status":"SKIP - fill all three test values"}',true);
    return;
  end if;
  if not isfinite(start_at) or start_at > now() then
    perform set_config('sb_check.event','{"status":"CHECK - invalid or future start time"}',true);
    return;
  end if;
  select is_active into caller_active from public.profiles
    where id=caller and role='telecaller';
  if not found then
    perform set_config('sb_check.event','{"status":"CHECK - test caller profile or role missing"}',true);
    return;
  end if;
  select assigned_to into owner_id from public.leads where id=lead;
  if not found then
    perform set_config('sb_check.event','{"status":"CHECK - test lead missing"}',true);
    return;
  end if;
  owner_state := case when owner_id is null then 'unassigned'
                      when owner_id=caller then 'test caller' else 'other' end;
  select max(assigned_at), max(assigned_at) filter (where assigned_to=caller),
         count(*) filter (where assigned_to=caller)
    into latest_at,caller_at,caller_events
    from public.lead_assignments where lead_id=lead and assigned_at>=start_at;
  select count(*) into latest_rows from public.lead_assignments
    where lead_id=lead and assigned_at=latest_at;
  if latest_rows=1 then
    select case when assigned_to is null then 'unassigned'
                when assigned_to=caller then 'test caller' else 'other' end
      into latest_recipient from public.lead_assignments where lead_id=lead and assigned_at=latest_at;
  elsif latest_rows>1 then
    latest_recipient := 'ambiguous - tied timestamps';
  end if;
  select count(*) into same_time_events from public.lead_assignments
    where lead_id=lead and assigned_to=caller and assigned_at=caller_at;
  select count(*),count(*) filter (where title='New lead assigned')
    into exact_count,alert_count from public.notifications
    where lead_id=lead and user_id=caller and created_at=caller_at;
  select count(*),count(distinct user_id) into admin_alerts,admin_recipients
    from public.notifications where lead_id=lead and created_at=caller_at
      and title='Lead assigned' and user_id<>caller;
  select count(*) into admins_now from public.profiles where role='admin' and is_active;
  status := case
    when latest_at is null then 'NO HISTORY in window'
    when caller_at is null then 'NO HISTORY for test caller in window'
    when same_time_events>1 or latest_rows>1 then 'CHECK - tied history rows'
    when alert_count>1 or admin_alerts>admin_recipients then 'CHECK - duplicate alert rows'
    when alert_count=0 then 'CHECK - missing exact caller assignment alert'
    when admin_recipients<>admins_now then 'CHECK - admin count differs from current roster'
    when owner_state<>'test caller' or latest_recipient<>'test caller' then 'CHECK - changed owner or history mismatch'
    when not caller_active then 'CHECK - inactive caller'
    else 'PASS - assignment and matching rows present' end;
  perform set_config('sb_check.event',jsonb_build_object(
    'status',status, 'current_owner',owner_state, 'test_caller_active',caller_active,
    'since',start_at,'latest_history_at',latest_at,'latest_recipient',latest_recipient,
    'caller_events_since',caller_events,'caller_last_assigned_at',caller_at,
    'caller_events_at_that_time',same_time_events,'all_caller_alerts_at_that_time',exact_count,
    'caller_assignment_alerts',alert_count,'admin_assignment_alerts',admin_alerts,
    'distinct_admin_alert_recipients',admin_recipients,'active_admins_now',admins_now
  )::text,true);
  perform set_config('sb_check.event_at',coalesce(caller_at::text,''),true);
  perform set_config('sb_check.ready','yes',true);
exception when others then
  perform set_config('sb_check.ready','no',true);
  perform set_config('sb_check.event',jsonb_build_object(
    'status','CHECK - inputs or owner query failed','sqlstate',sqlstate)::text,true);
end $owner$;

-- Simulate the test caller using transaction-local Supabase claims.
-- Only this transaction sees the temporary caller identity. No sign-in is performed.
set local role authenticated;
do $visibility$
declare
  lead uuid;
  caller uuid;
  event_at timestamptz;
  visible_leads bigint;
  visible_events bigint;
  visible_alerts bigint;
  unread bigint;
  expected bigint;
  status text;
begin
  if current_setting('sb_check.ready',true) is distinct from 'yes' then
    perform set_config('sb_check.visibility','{"status":"SKIP - need valid test inputs"}',true);
    return;
  end if;
  lead := current_setting('sb_check.lead')::uuid;
  caller := current_setting('sb_check.caller')::uuid;
  event_at := nullif(current_setting('sb_check.event_at'),'')::timestamptz;
  expected := (current_setting('sb_check.event')::jsonb->>'caller_assignment_alerts')::bigint;
  perform set_config('request.jwt.claim.sub',caller::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.aal','aal1',true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'role','authenticated','sub',caller,'aal','aal1')::text,true);
  if auth.uid() is distinct from caller or current_user<>'authenticated' then
    perform set_config('sb_check.visibility','{"status":"CHECK - caller claims unavailable"}',true);
    return;
  end if;
  select count(*) into visible_leads from public.leads where id=lead;
  select count(*) into visible_events from public.lead_assignments
    where lead_id=lead and assigned_to=auth.uid() and assigned_at=event_at;
  select count(*), count(*) filter (where read_at is null) into visible_alerts,unread
    from public.notifications where lead_id=lead and user_id=auth.uid()
      and created_at=event_at and title='New lead assigned';
  status := case when not row_security_active('public.notifications'::regclass) then 'CHECK - notification RLS inactive'
    when event_at is null then 'NO HISTORY for caller in window'
    when visible_leads=0 then 'HIDDEN - verify current owner and active profile'
    when visible_events=0 then 'CHECK - history hidden'
    when expected=0 then 'CHECK - owner found no matching alert'
    when visible_alerts<>expected then 'CHECK - caller sees fewer alerts than owner'
    when visible_alerts>1 then 'CHECK - duplicate alerts visible'
    when unread=0 then 'VISIBLE - already read'
    else 'PASS - caller sees unread alert' end;
  perform set_config('sb_check.visibility',jsonb_build_object(
    'status',status,'caller_identity_matches',true,'lead_rows',visible_leads,
    'matching_history',visible_events,'matching_alerts',visible_alerts,'unread',unread,
    'notifications_rls_effective',row_security_active('public.notifications'::regclass)
  )::text,true);
exception when others then
  perform set_config('sb_check.visibility',jsonb_build_object(
    'status','CHECK - test role query failed, review grants and policies','sqlstate',sqlstate)::text,true);
end $visibility$;
reset role;

-- The final grid shows all five checks. The text search is only a heuristic.
-- Read the actual function body, especially if it delegates to another routine.
-- A publication entry alone cannot prove that a browser received an event.
with rpc as (
  select p.prosecdef,
         pg_get_function_arguments(p.oid) arguments,
         pg_get_functiondef(p.oid) definition,
         p.oid=to_regprocedure('public.assign_lead(uuid,uuid,text)')
           and p.proargnames[1:3]=array['p_assigned_to','p_lead_id','p_reason'] signature_ok,
         has_function_privilege('authenticated',p.oid,'EXECUTE') executable,
         p.prosrc ~* 'insert[[:space:]]+into[[:space:]]+("?[a-z_]+"?\.)?"?lead_assignments"?([[:space:]]|\()' history_hint
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='assign_lead' and p.prokind='f'
), ins as (
  select t.tgname, t.tgenabled in ('O','A') enabled_for_app,
         t.tgenabled mode, t.tgfoid::regprocedure::text routine,
         (t.tgtype & 1)=1 and (t.tgtype & 2)=0 after_each_row,
         (t.tgname in ('notify_on_lead_assignment','sb_notify_assignment_insert')
          or p.proname in ('notify_lead_assignment','sb_notify_assignment')) known,
         p.prosrc ~* 'insert[[:space:]]+into[[:space:]]+("?[a-z_]+"?\.)?"?notifications"?([[:space:]]|\()' alert_hint,
         pg_get_triggerdef(t.oid) definition
  from pg_trigger t join pg_proc p on p.oid=t.tgfoid
  where t.tgrelid=to_regclass('public.lead_assignments') and not t.tgisinternal and (t.tgtype & 4)=4
), secured as (
  select c.relname, c.relrowsecurity rls, c.relforcerowsecurity forced,
         has_table_privilege('authenticated',c.oid,'SELECT') can_select,
         (select jsonb_agg(jsonb_build_object('policy',policyname,'mode',permissive,
           'roles',roles,'command',cmd,'using',qual) order by policyname)
          from pg_policies where schemaname='public' and tablename=c.relname
            and cmd in ('SELECT','ALL')) read_policies
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname in ('profiles','leads','lead_assignments','notifications')
), realtime as (
  select p.pubname is not null publication_exists, p.pubinsert publishes_inserts,
         t.tablename is not null notifications_member, to_jsonb(t)->'rowfilter' row_filter,
         to_jsonb(t)->'attnames' published_columns
  from (values ('supabase_realtime')) x(name)
  left join pg_publication p on p.pubname=x.name
  left join pg_publication_tables t on t.pubname=p.pubname
    and t.schemaname='public' and t.tablename='notifications'
)
select '1. Assignment RPC' as check_name,
  case when count(*)=0 then 'MISSING'
       when count(*)>1 then 'CHECK - multiple overloads'
       when bool_and(coalesce(signature_ok,false) and executable and history_hint) then 'REVIEW - expected signature, grant and INSERT hint'
       else 'CHECK - review signature, grant and history insert' end as result,
  jsonb_agg(jsonb_build_object('arguments',arguments,'matches_client',signature_ok,
    'security_definer',prosecdef,'authenticated_execute',executable,
    'history_insert_hint',history_hint,'full_definition',definition)) details
from rpc
union all
select '2. Assignment INSERT triggers',
  case when count(*) filter (where enabled_for_app and (known or alert_hint))>1 then 'CHECK - possible duplicate notification triggers'
       when count(*) filter (where tgname='sb_notify_assignment_insert')=0
         then 'CHECK - sb_notify_assignment_insert missing, inspect other triggers'
       when count(*) filter (where tgname='sb_notify_assignment_insert' and enabled_for_app and after_each_row and alert_hint)=0
         then 'CHECK - sb_notify_assignment_insert disabled, misconfigured or different body'
       else 'PASS - sb_notify_assignment_insert enabled, no recognised duplicate' end,
  coalesce(jsonb_agg(to_jsonb(ins) order by tgname),'[]'::jsonb)
from ins
union all
select '3. Existing assignment and alerts', current_setting('sb_check.event')::jsonb->>'status',
  current_setting('sb_check.event')::jsonb - 'status'
union all
select '4a. Test caller access', current_setting('sb_check.visibility')::jsonb->>'status',
  current_setting('sb_check.visibility')::jsonb - 'status'
union all
select '4b. Grants and read policies',
  case when count(*)=4 and bool_and(rls and can_select and read_policies is not null)
     and has_schema_privilege('authenticated','public','USAGE') then 'REVIEW - policies listed'
     else 'CHECK - table, grant, RLS or policy missing' end,
  jsonb_build_object('schema_usage',has_schema_privilege('authenticated','public','USAGE'),
    'tables',jsonb_agg(to_jsonb(secured) order by relname))
from secured
union all
select '5. Supabase Realtime',
  case when not publication_exists then 'MISSING - publication'
       when not notifications_member then 'MISSING - notifications membership'
       when not publishes_inserts then 'CHECK - INSERT publication disabled'
       when row_filter is not null and row_filter<>'null'::jsonb then 'CHECK - publication row filter'
       when published_columns is not null and not (published_columns ?& array['user_id','lead_id','title','id','created_at','read_at'])
         then 'CHECK - required event columns omitted'
       else 'PASS - INSERT publication configured' end, to_jsonb(realtime)
from realtime
order by 1;
rollback;
