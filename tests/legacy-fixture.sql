-- Synthetic data to check a repeatable in-place upgrade, only in tests/run-db.mjs.
insert into auth.users(id) values ('10000000-0000-4000-8000-000000000001');
insert into public.profiles(id,full_name,role)
 select id,'Example Staff','admin' from auth.users;
insert into public.leads(id,patient_name,mobile,city,notes,created_by)
 select '20000000-0000-4000-8000-000000000001','నమూనా','legacy-format','Test City',
 repeat('x',4001),id from auth.users;
insert into public.lead_assignments(lead_id,assigned_by,reason)
 select id, created_by,'Legacy fixture' from public.leads;
insert into public.call_logs(lead_id,employee_id,outcome,notes)
 select id, created_by,'Legacy outcome','Synthetic note' from public.leads;
insert into public.notifications(lead_id,user_id,title,body)
 select id,created_by,'Legacy notification','Original fictional text' from public.leads;
insert into public.follow_ups(lead_id,assigned_to,due_at)
 select id,created_by,now() from public.leads;
insert into public.lead_activities(lead_id,actor_id,action)
 select id,created_by,'Example activity' from public.leads;
insert into public.audit_logs(entity_id,actor_id,action,entity_type)
 select id,created_by,'Example audit','lead' from public.leads;
