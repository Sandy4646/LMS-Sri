-- For the isolated test runner only. All records are synthetic and rolled back.
begin;
insert into auth.users (id) values
 ('30000000-0000-4000-8000-000000000001'), ('30000000-0000-4000-8000-000000000002'),
 ('30000000-0000-4000-8000-000000000003'), ('30000000-0000-4000-8000-000000000004');

insert into public.profiles(id, full_name, role, is_active) values
 ('30000000-0000-4000-8000-000000000001','Test Admin One','admin',true),
 ('30000000-0000-4000-8000-000000000002','Test Admin Two','admin',true),
 ('30000000-0000-4000-8000-000000000003','Test Admin Inactive','admin',false),
 ('30000000-0000-4000-8000-000000000004','Test Caller','telecaller',true);

do $$
begin
  if has_function_privilege('anon','public.consume_admin_action(uuid,text)','EXECUTE')
     or has_function_privilege('authenticated','public.consume_admin_action(uuid,text)','EXECUTE')
     or has_schema_privilege('authenticated','crm_internal','USAGE')
     or has_table_privilege('anon','crm_internal.admin_action_limits','SELECT')
     or has_table_privilege('authenticated','crm_internal.admin_action_limits','UPDATE') then
    raise exception 'Browser roles have unexpected counter permissions';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  actor uuid := '30000000-0000-4000-8000-000000000001';
  second_admin uuid := '30000000-0000-4000-8000-000000000002';
  blocked uuid;
  action_name text;
  quota integer;
begin
  for action_name, quota in select * from (values
    ('delete_user', 5), ('create_user', 10), ('update_password', 10), ('list_users', 30)
  ) as limits(action_name, quota) loop
    for i in 1..quota loop
      if public.consume_admin_action(actor, action_name) is distinct from 0 then
        raise exception 'Unexpected quota for %', action_name;
      end if;
    end loop;
    if public.consume_admin_action(actor, action_name) not between 1 and 60 then
      raise exception 'No retry time for %', action_name;
    end if;
    if public.consume_admin_action(second_admin, action_name) is distinct from 0 then
      raise exception 'Limit leaked between actors';
    end if;
  end loop;

  foreach blocked in array array['30000000-0000-4000-8000-000000000003'::uuid,
                                 '30000000-0000-4000-8000-000000000004'::uuid] loop
    begin
      perform public.consume_admin_action(blocked, 'list_users');
      raise exception 'Non-admin or inactive admin was accepted';
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.consume_admin_action(actor, 'unsupported');
    raise exception 'Unknown action was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
update crm_internal.admin_action_limits set window_start = now() - interval '61 seconds'
where actor_id = '30000000-0000-4000-8000-000000000001' and action = 'create_user';

set local role service_role;
do $$
begin
  if public.consume_admin_action('30000000-0000-4000-8000-000000000001', 'create_user') is distinct from 0 then
    raise exception 'Counter did not reset after fixed window';
  end if;
end;
$$;
rollback;
