// This test runs only in a new in-memory PostgreSQL engine. It accepts no remote connection.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const db = new PGlite({ extensions: { pgcrypto } });
async function sql(file) {
  try {
    await db.exec(read(file));
    console.log('PASS', file);
  } catch (err) {
    console.error(file, err.message, err.detail ?? '', err.where ?? '', err.position ?? '');
    throw new Error('Local SQL verification failed');
  }
}
try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table auth.mfa_factors(user_id uuid, status text, factor_type text);
    create function auth.jwt() returns jsonb language sql stable as $$
      select jsonb_build_object('aal', coalesce(nullif(current_setting('request.jwt.claim.aal',true),''),'aal1'))
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    create publication supabase_realtime;
  `);
  await sql('../supabase/schema.sql');
  if (process.argv.includes('--legacy')) {
    for (const name of ['fixes_lead_workflows','fix_profiles_and_assignment','notifications_triggers',
      'notification_admin_assignee_migration','assignment_notification_repair','delete_user_fk_migration']) {
      await sql('../supabase/' + name + '.sql');
    }
  }
  if (!process.argv.includes('--baseline')) {
    const preserve = process.argv.includes('--preserve');
    async function snapshot() {
      const data = {};
      for (const table of ['auth.users','public.profiles','public.leads','public.lead_assignments',
        'public.call_logs','public.notifications','public.follow_ups','public.lead_activities','public.audit_logs']) {
        data[table] = (await db.query('select * from '+table+' order by id')).rows;
        assert.ok(data[table].length>0,table);
      }
      return data;
    }
    if (preserve) await sql('./legacy-fixture.sql');
    const before = preserve && await snapshot();
    for (let pass=0; pass<2; pass++) {
      const repair = process.argv.includes('--repair');
      if (!repair || pass===0) await sql('../supabase/security_hardening.sql');
      if (repair && pass===0) {
        // Reproduce an old assignment writer, disabled trigger, duplicates
        // and missing publication membership inside this disposable DB only.
        await db.exec(`
          create or replace function public.assign_lead(p_assigned_to uuid,p_lead_id uuid,p_reason text default null)
            returns void language plpgsql as $$ begin return; end $$;
          alter table public.lead_assignments disable trigger sb_notify_assignment_insert;
          create trigger notify_on_lead_assignment after insert on public.lead_assignments
            for each row execute function public.sb_notify_assignment();
          create trigger renamed_copy after insert on public.lead_assignments
            for each row execute function public.sb_notify_assignment();
          alter publication supabase_realtime drop table public.notifications;
          revoke select on public.notifications from authenticated;
        `);
      }
      await sql('../supabase/assignment_notifications.sql');
      if (!process.argv.includes('--core-only')) await sql('../supabase/admin_rate_limits.sql');
    }
    const checks = await db.exec(read('../supabase/diagnostics/Check_Assignment_Notifications.sql'));
    const report = checks.find(r=>r.rows?.[0]?.check_name)?.rows;
    assert.equal(report.length,6);
    assert.match(report[0].result,/expected signature/);
    assert.match(report[1].result,/^PASS/);
    assert.match(report[5].result,/^PASS/);
    console.log('PASS read-only diagnostics, RPC, one active trigger and publication');
    if (preserve) {
      assert.deepEqual(await snapshot(),before);
      console.log('PASS every synthetic legacy row and field preserved through two migrations');
    } else {
    await sql('./db_security.sql');
    if (!process.argv.includes('--core-only')) await sql('./edge_rate_limits.sql');
    assert.equal((await db.query('select count(*)::integer as n from auth.users')).rows[0].n,0);
    console.log('PASS synthetic fixtures rolled back');
    }
  }
} finally {
  await db.close();
}
