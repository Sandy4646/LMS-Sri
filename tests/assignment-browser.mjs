// Run from the project root. No network passthrough, live accounts or real data.
// Only the transport and authentication are stubbed. The app, RPC, triggers,
// read receipts and row-level permissions execute against the uploaded code.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { chromium } from "playwright-core";
import { build } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const read = path => readFileSync(path, "utf8");
const db = new PGlite({extensions:{pgcrypto}});
const [admin, caller, lead] = [1,2,3].map(n=>"00000000-0000-4000-8000-00000000000"+n);
const rows = async (sql, params=[]) => (await db.query(sql, params)).rows;
const errors = [], warnings = [];
const counts = {leads:0, notifications:0};
const host = "https://crm.test";
const headers = Object.fromEntries(JSON.parse(read("vercel.json")).headers[0].headers.map(h=>[h.key,h.value]));
const built = await build({
  envFile:false, logLevel:"error",
  resolve:{alias:[{find:/^(?:\.\/lib|\.)\/supabase$/, replacement:resolve("tests/assignment-fixture.mjs")}]},
  build:{write:false}
});
const files = new Map(built.output.map(f=>["/"+f.fileName,f.code ?? f.source]));
const browser = await chromium.launch({
  executablePath:process.env.CHROMIUM_PATH || resolve("node_modules/.browser-tools/chromium"),
  headless:true,args:["--disable-gpu","--disable-background-networking"]
});

// Each binding has a fixed identity. PostgreSQL scopes the role and identity
// to one transaction so concurrent pages cannot pass credentials to each other.
async function request(id, {name,args,table,filters,values,limit,single}) {
  return db.transaction(async tx=>{
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
    if(name) {
      assert.equal(name,"assign_lead");
      await tx.query("select public.assign_lead(p_assigned_to=>$1,p_lead_id=>$2,p_reason=>$3)",
        [args.p_assigned_to,args.p_lead_id,args.p_reason]);
      return null;
    }
    if(values) {
      assert.equal(table,"notifications");
      assert.ok(values.read_at);
      const receipt = filters.id
        ? await tx.query("update notifications set read_at=$1 where id=$2 returning id",
          [values.read_at,filters.id])
        : await tx.query("update notifications set read_at=$1 where user_id=$2 and read_at is null returning id",
          [values.read_at,filters.user_id]);
      assert.equal(receipt.rows.length,1);
      return single ? receipt.rows[0] : receipt.rows;
    }
    if(id===caller && table in counts) counts[table]++;
    const queries = {
      profiles: single ? ["select * from profiles where id=$1",[filters.id]] :
        ["select * from profiles where is_active order by full_name",[]],
      leads:["select * from leads order by created_at desc",[]],
      lead_assignments:["select * from lead_assignments order by assigned_at desc",[]],
      call_logs:["select * from call_logs",[]],
      notifications:["select * from notifications where user_id=$1 order by created_at desc,id desc limit $2",
        [filters.user_id,limit]]
    };
    if(table==="notifications") { assert.equal(filters.user_id,id); assert.equal(limit,50); }
    const result = await tx.query(...queries[table]);
    return single ? result.rows[0] : result.rows;
  });
}

async function signIn(id) {
  const ctx = await browser.newContext({serviceWorkers:"block",viewport:{width:1400,height:900}});
  await ctx.routeWebSocket("**/*", ws=>{errors.push("unexpected socket");ws.close();});
  await ctx.route("**/*", route=>{
    const url = new URL(route.request().url());
    if(url.hostname==="fonts.googleapis.com") return route.fulfill({contentType:"text/css",body:""});
    if(url.origin!==host) {errors.push("unexpected request");return route.abort();}
    const key = files.has(url.pathname) ? url.pathname : "/index.html";
    const type = key.endsWith(".js") ? "text/javascript" : key.endsWith(".css") ? "text/css" : "text/html";
    return route.fulfill({body:files.get(key),contentType:type,headers});
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror",err=>errors.push(err.message));
  page.on("console",msg=>{
    if(msg.type()==="error") errors.push(msg.text());
    if(msg.type()==="warning") warnings.push(msg.text());
  });
  await page.addInitScript(uid=>{window.fixtureUser=uid;},id);
  await page.exposeFunction("fixtureRequest",req=>request(id,req).catch(e=>{errors.push(e.message);throw e;}));
  if(id===caller) await page.clock.install();
  const role = id===admin ? "admin" : "caller";
  await page.goto(host+(id===admin?"/assignment":"/leads"));
  await page.locator("input[type=email]").fill(role+"@example.invalid");
  await page.locator("input[type=password]").fill("fixture-only");
  await page.locator(".login-form button.primary-btn").click();
  await page.locator("h1").filter({hasText:id===admin?"Lead assignment":"All leads"}).waitFor();
  return page;
}

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table auth.mfa_factors(user_id uuid, status text, factor_type text);
    create function auth.jwt() returns jsonb language sql stable as $$ select '{"aal":"aal1"}'::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth,public to anon,authenticated,service_role;
    create publication supabase_realtime;
  `);
  for(const file of ["schema","security_hardening","assignment_notifications"]) {
    await db.exec(read("supabase/"+file+".sql"));
  }
  await db.exec(`
    insert into auth.users(id) values ('${admin}'),('${caller}');
    insert into profiles(id,full_name,role) values ('${admin}','Test Admin','admin'),('${caller}','Test Caller','telecaller');
    insert into leads(id,patient_name,mobile,created_by) values ('${lead}','Synthetic Lead','9000000001','${admin}');
  `);
  const [manager,staff] = await Promise.all([signIn(admin),signIn(caller)]);
  await staff.setViewportSize({width:390,height:844});
  const badge = staff.locator(".notification-count");
  const unread = () => badge.filter({hasText:/^1$/}).waitFor({timeout:3000});
  const inbox = ()=>rows("select * from notifications where user_id=$1 order by created_at desc",[caller]);
  const assign = async (value)=>{
    const tr = manager.locator("tr").filter({hasText:"Synthetic Lead"});
    await tr.locator("select").selectOption(value);
    await tr.locator("button").click();
    await tr.locator("td:nth-child(3)").filter({hasText:value?"Test Caller":"Unassigned"}).waitFor();
    await manager.getByText("Lead assignment saved.").waitFor();
  };
  assert.ok(counts.notifications>0);
  assert.equal(await staff.locator("tr.clickable").count(),0);
  assert.equal(await badge.count(),0);
  await assign(caller);
  const initial = await inbox();
  assert.equal(initial.length,1);
  const [first] = initial;
  assert.equal(first.lead_id,lead);
  assert.equal(first.read_at,null);
  const diagnostic = read("supabase/diagnostics/Check_Assignment_Notifications.sql")
    .replace("'sb_check.lead',   ''", "'sb_check.lead', '"+lead+"'")
    .replace("'sb_check.caller', ''", "'sb_check.caller', '"+caller+"'")
    .replace("'sb_check.since',  ''", "'sb_check.since', '2000-01-01T00:00:00Z'");
  const results = (await db.exec(diagnostic)).find(r=>r.rows?.[0]?.check_name).rows;
  for (const i of [1,2,3,5]) assert.match(results[i].result,/^PASS/);
  console.log("PASS read-only SQL matches the actual assignment and the telecaller sees the same unread alert");
  // Simulate a duplicate delivery of the committed row before the list reloads.
  await staff.evaluate(row=>{window.fixture.emit(row);window.fixture.emit(row);},first);
  await unread();
  await staff.locator('button[aria-label="Notifications"]').click();
  assert.equal(await staff.locator(".notification-open").count(),1);
  const menu = await staff.locator(".notification-panel").boundingBox();
  assert.ok(menu.x>=0 && menu.x+menu.width<=390,JSON.stringify(menu));
  const desktop = await staff.evaluate(()=>window.fixture.desktop);
  assert.equal(desktop.length,1);
  assert.doesNotMatch(JSON.stringify(desktop),/Synthetic Lead|9000000001/);
  await staff.locator(".notification-open").click();
  await staff.waitForURL(host+"/leads/"+lead);
  await staff.locator(".modal").getByText("Synthetic Lead",{exact:true}).waitFor();
  await badge.waitFor({state:"hidden"});
  assert.ok((await inbox())[0].read_at);
  console.log("PASS committed assignment, two isolated screens, one bell and one private desktop alert after duplicate delivery, correct lead opened and read saved");
  await staff.locator(".modal-head button").click();
  await staff.setViewportSize({width:1400,height:900});
  await staff.evaluate(()=>window.fixture.openDesktop());
  await staff.waitForURL(host+"/leads/"+lead);
  await staff.locator(".modal").getByText("Synthetic Lead",{exact:true}).waitFor();
  await staff.locator(".modal-head button").click();
  console.log("PASS phone-sized in-app menu and desktop alert both open the right lead");
  await assign("");
  await assign(caller);
  const notices = await inbox();
  assert.equal(notices.length,2);
  assert.notEqual(notices[0].id,first.id);
  assert.equal(notices[0].read_at,null);
  assert.equal(await badge.count(),0);
  await staff.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await unread();
  console.log("PASS reassignment to the same caller creates a fresh notification recovered on focus");
  await staff.locator('button[aria-label="Notifications"]').click();
  await staff.locator(".notification-open").first().click();
  await badge.waitFor({state:"hidden"});
  await staff.locator(".modal-head button").click();
  await staff.evaluate(()=>window.fixture.status("CHANNEL_ERROR"));
  await staff.locator('button[aria-label="Notifications"]').click();
  const warning = staff.locator(".notification-message[role=status]");
  await warning.filter({hasText:/30 seconds/}).waitFor();
  assert.match(warnings.join(" "),/CHANNEL_ERROR/);
  assert.doesNotMatch(warnings.join(" ")+await warning.innerText(),/PRIVATE_FIXTURE/);
  await assign(""); await assign(caller);
  assert.deepEqual((await rows("select assigned_to from lead_assignments order by assigned_at")).map(r=>r.assigned_to),
    [caller,null,caller,null,caller]);
  assert.equal((await inbox()).length,3);
  await staff.clock.fastForward(30_010);
  await unread();
  console.log("PASS channel error and missed delivery recovered on 30-second poll, all five assignment history records preserved");
  await staff.clock.fastForward(1000);
  await staff.waitForTimeout(200);
  const before = {...counts};
  await staff.clock.fastForward(30_010);
  await staff.waitForTimeout(250);
  assert.ok(counts.notifications>before.notifications);
  assert.equal(counts.leads,before.leads);
  console.log("PASS unchanged inbox poll does not reload leads");
  await staff.evaluate(()=>window.fixture.status("SUBSCRIBED"));
  await warning.waitFor({state:"hidden"});
  await staff.getByRole("button",{name:"Mark all as read"}).click();
  await badge.waitFor({state:"hidden"});
  assert.ok((await inbox()).every(n=>n.read_at));
  assert.equal((await rows("select id from notifications where user_id=$1 and read_at is null",[admin])).length,5);
  assert.deepEqual(errors,[]);
  console.log("PASS reconnect clears warning, mark-all stays scoped to telecaller, no external requests or leaked error text");
} catch(e) {
  console.error(errors, e.message, e.detail ?? "");
  throw e;
} finally {
  await browser.close();
  await db.close();
}
