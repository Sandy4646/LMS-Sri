-- Synthetic fixtures for tests/run-db.mjs, never for a hosted database.
begin;
set local plpgsql.check_asserts = on;
insert into auth.users(id)
  select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
  from generate_series(1,4) n;
insert into public.profiles(id, full_name, role, is_active) values
  ('00000000-0000-4000-8000-000000000001','Test Admin','admin',true),
  ('00000000-0000-4000-8000-000000000002','First Caller','telecaller',true),
  ('00000000-0000-4000-8000-000000000003','Other Caller','telecaller',true),
  ('00000000-0000-4000-8000-000000000004','Disabled Admin','admin',false);

-- The Edge Functions need profile access. No public or anonymous read.
do $$
begin
  assert has_table_privilege('service_role','public.profiles','SELECT, INSERT');
  assert not has_table_privilege('anon','public.leads','SELECT');
  assert not has_function_privilege('anon','public.assign_lead(uuid,uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.record_lead_call(uuid,text,text,timestamptz)','EXECUTE');
  assert not has_table_privilege('authenticated','public.lead_assignments','INSERT');
  assert not has_table_privilege('authenticated','public.call_logs','INSERT');
  assert not has_table_privilege('authenticated','public.audit_logs','INSERT');
  assert not has_table_privilege('authenticated','public.lead_activities','INSERT');
  assert not has_column_privilege('authenticated','public.profiles','role','UPDATE');
  assert not has_column_privilege('authenticated','public.leads','created_at','UPDATE');
  assert not has_column_privilege('authenticated','public.leads','assigned_to','UPDATE');
  assert not has_column_privilege('authenticated','public.notifications','body','UPDATE');
  begin
    update public.profiles set full_name = repeat('n',121);
    assert false, 'Long staff name accepted';
  exception when invalid_parameter_value then null; end;
end $$;

-- A new lead follows the exact browser column list.
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
do $$
declare
  lead uuid;
  caller uuid := '00000000-0000-4000-8000-000000000002';
begin
  assert public.is_admin(), 'Non-enrolled admin should retain access';
  assert (select count(*) from public.profiles) = 4;
  insert into public.leads(patient_name, mobile, city, condition, source, priority, notes, created_by, status)
    values ('  నమూనా  ', '9000000001', repeat('c',120), repeat('x',120), repeat('s',80),
            'high', repeat('n',4000), auth.uid(), 'new') returning id into lead;
  perform set_config('test.first_lead',lead::text,true);
  assert (select patient_name from public.leads where id=lead) = 'నమూనా';
  insert into public.leads(patient_name, mobile, created_by)
    values ('Second example','9000000002',auth.uid()) returning id into lead;
  perform set_config('test.other_lead',lead::text,true);
  begin
    insert into public.leads(patient_name, mobile, created_by) values ('Example','9000000023',caller);
    assert false, 'Incorrect creator accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.leads(patient_name, mobile, created_by) values (E'  \t ','9000000001',auth.uid());
    assert false, 'Blank name accepted';
  exception when invalid_parameter_value then null; end;
  begin
    insert into public.leads(patient_name, mobile, created_by) values ('Sample','1234567890',auth.uid());
    assert false, 'Bad mobile accepted';
  exception when invalid_parameter_value then null; end;
  begin
    insert into public.leads(patient_name, mobile, created_by, notes)
      values ('Sample','9000000002',auth.uid(),repeat('n',4001));
    assert false, 'Long notes accepted';
  exception when invalid_parameter_value then null; end;
  begin
    insert into public.leads(patient_name,mobile,created_by,city)
      values ('Sample','9000000002',auth.uid(),repeat('x',121));
    assert false, 'Long city accepted';
  exception when invalid_parameter_value then null; end;
  begin
    insert into public.leads(patient_name,mobile,created_by,condition)
      values ('Sample','9000000002',auth.uid(),repeat('x',121));
    assert false, 'Long condition accepted';
  exception when invalid_parameter_value then null; end;
  begin
    insert into public.leads(patient_name,mobile,created_by,source)
      values ('Sample','9000000002',auth.uid(),repeat('x',81));
    assert false, 'Long source accepted';
  exception when invalid_parameter_value then null; end;
  perform public.assign_lead(caller,current_setting('test.first_lead')::uuid,'Test');
  perform public.assign_lead(caller,current_setting('test.first_lead')::uuid,'No change');
  assert (select count(*) from public.lead_assignments) = 1;
  assert (select count(*) from public.notifications) = 1, 'Only own alert is visible';
  assert (select count(*) from public.lead_activities) = 1;
  perform public.assign_lead('00000000-0000-4000-8000-000000000003',lead);
end $$;
reset role;

-- Verify both assignment recipients and add representative historical rows.
do $$
begin
  assert (select count(*) from public.notifications) = 4, 'Expected 2 alerts per assignment';
end $$;
insert into public.follow_ups(lead_id,assigned_to,due_at)
  select id,assigned_to,now() from public.leads;
insert into public.audit_logs(entity_type, action) values ('lead','example');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
do $$
declare
  lead uuid := current_setting('test.first_lead')::uuid;
  other uuid := current_setting('test.other_lead')::uuid;
  due timestamptz := now() + interval '1 day';
  call_id uuid;
begin
  assert (select count(*) from public.profiles) = 1;
  assert (select count(*) from public.leads) = 1;
  assert (select count(*) from public.lead_assignments) = 1;
  assert (select count(*) from public.follow_ups) = 1;
  assert (select count(*) from public.notifications) = 1;
  assert not exists(select 1 from public.audit_logs);
  update public.leads set status='interested' where id=lead;
  assert found, 'Own status change failed';
  update public.leads set status='interested' where id=other;
  assert not found, 'Unassigned lead changed';
  begin
    update public.leads set mobile='9000000099' where id=lead;
    assert false, 'Mobile edit accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.assign_lead(null,lead);
    assert false, 'Caller assignment accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_lead_call(other,'No answer');
    assert false, 'Unassigned call logged';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_lead_call(lead,'Unexpected outcome');
    assert false, 'Bad outcome accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_lead_call(lead,'Interested',repeat('n',4001));
    assert false, 'Long call notes accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_lead_call(lead,'Busy',null,'infinity');
    assert false, 'Infinite callback accepted';
  exception when invalid_parameter_value then null; end;
  call_id := public.record_lead_call(lead,'Call back requested',repeat('n',4000),due);
  assert exists(select 1 from public.call_logs where id=call_id and employee_id=auth.uid());
  assert exists(select 1 from public.leads where id=lead and next_follow_up_at=due
                and status = 'follow_up_scheduled');
  assert exists(select 1 from public.notifications where lead_id=lead and due_at=due);
  update public.notifications set read_at=now() where user_id = auth.uid() and read_at is null;
  assert found and not exists(select 1 from public.notifications where read_at is null);
  perform public.record_lead_call(lead,'Appointment confirmed');
  assert exists(select 1 from public.leads where id=lead and next_follow_up_at is null
                and status = 'appointment_confirmed');
end $$;
reset role;

-- Disable the caller while their existing identity is still present.
update public.profiles set is_active=false where id=auth.uid();
set local role authenticated;
do $$
begin
  assert (select count(*) from public.profiles where not is_active) = 1;
  assert public.current_user_role() is null;
  assert not exists(select 1 from public.leads);
  assert not exists(select 1 from public.follow_ups);
  assert not exists(select 1 from public.lead_assignments);
  assert not exists(select 1 from public.call_logs);
  assert not exists(select 1 from public.lead_activities);
  assert not exists(select 1 from public.notifications);
  assert not exists(select 1 from public.audit_logs);
  update public.leads set status = 'closed';
  assert not found;
  update public.notifications set read_at=now();
  assert not found;
  begin
    perform public.record_lead_call(current_setting('test.first_lead')::uuid,'No answer');
    assert false, 'Inactive caller logged a call';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000004';
do $$
begin
  assert not public.is_admin();
  assert not exists(select 1 from public.leads);
  assert not exists(select 1 from public.audit_logs);
  begin
    perform public.assign_lead(null,current_setting('test.first_lead')::uuid);
    assert false, 'Disabled administrator changed an assignment';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Check enrolled-admin step-up while keeping profile lookup available.
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
insert into auth.mfa_factors(user_id,status,factor_type) values (auth.uid(),'verified','totp');
set local role authenticated;
set local request.jwt.claim.aal = 'aal1';
do $$
begin
  assert not public.is_admin();
  assert (select count(*) from public.profiles) = 1, 'Step-up profile unavailable';
  assert not exists(select 1 from public.leads);
  begin
    perform public.assign_lead(null,current_setting('test.first_lead')::uuid);
    assert false, 'Admin changed an assignment before step-up';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.aal = 'aal2';
do $$
begin
  assert public.is_admin();
  assert (select count(*) from public.leads) = 2;
  assert (select count(*) from public.audit_logs) = 1;
  begin
    perform public.assign_lead('00000000-0000-4000-8000-000000000002',
                               current_setting('test.other_lead')::uuid);
    assert false, 'Inactive recipient accepted';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;

-- Simulate an aborted history insert. The owner and side effects must roll back.
create function pg_temp.interrupt_history()
returns trigger language plpgsql as $$
begin
  if new.reason = 'interrupted save' then
    raise exception 'Expected test interruption' using errcode='P0100';
  end if;
  return new;
end $$;
create trigger test_interrupted_save before insert on public.lead_assignments
  for each row execute function pg_temp.interrupt_history();
set local role authenticated;
do $$
declare
  lead uuid := current_setting('test.first_lead')::uuid;
  next_caller uuid := '00000000-0000-4000-8000-000000000003';
  alerts bigint := (select count(*) from public.notifications);
  activities bigint := (select count(*) from public.lead_activities);
begin
  begin
    perform public.assign_lead(next_caller,lead,'interrupted save');
    assert false, 'Expected atomic rollback';
  exception when sqlstate 'P0100' then null; end;
  assert (select count(*) from public.lead_assignments) = 2;
  assert (select count(*) from public.notifications) = alerts;
  assert (select count(*) from public.lead_activities) = activities;
  assert exists(select 1 from public.leads where id=lead and status='appointment_confirmed'
                and assigned_to='00000000-0000-4000-8000-000000000002');
  perform public.assign_lead(next_caller,lead);
  assert exists(select 1 from public.leads where id=lead and assigned_to=next_caller);
  perform public.assign_lead(null,current_setting('test.other_lead')::uuid);
  assert exists(select 1 from public.leads where assigned_to is null and status='new');
  assert (select count(*) from public.lead_assignments) = 4;
end $$;
reset role;
do $$
begin
  assert not exists(select 1 from public.notifications
                    where title || body ~ 'నమూనా|Second example|900000000|Test Admin|First Caller|Other Caller');
  assert not exists(select 1 from public.notifications
                    where user_id='00000000-0000-4000-8000-000000000004');
end $$;
update public.profiles set is_active = true where id='00000000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
set local request.jwt.claim.aal = 'aal1';
do $$
begin
  assert public.current_user_role()='telecaller';
  assert not exists(select 1 from public.leads);
  assert not exists(select 1 from public.follow_ups);
  assert not exists(select 1 from public.notifications);
  assert not exists(select 1 from public.call_logs);
end $$;
rollback;
