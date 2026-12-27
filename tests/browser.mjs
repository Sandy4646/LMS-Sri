// Use CHROMIUM_PATH to select a locally installed browser. No network passthrough.
import { chromium } from "playwright-core";
import { build } from "vite";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const binary = process.env.CHROMIUM_PATH || resolve("node_modules/.browser-tools/chromium");
assert(existsSync(binary),"Set CHROMIUM_PATH to an installed Chromium executable.");
const host = "https://crm.test";
const built = await build({
  envFile:false,logLevel:"error",
  resolve:{alias:[{find:/^(?:\.\/lib|\.)\/supabase$/, replacement:resolve("tests/ui-fixture.mjs")}]},
  build:{write:false}
});
const files = new Map(built.output.map(x=>["/"+x.fileName,x.code ?? x.source]));
const headers = Object.fromEntries(JSON.parse(readFileSync("vercel.json")).headers[0].headers.map(h=>[h.key,h.value]));
const browser=await chromium.launch({executablePath:binary,headless:true,args:["--disable-gpu","--disable-background-networking"]});
const context=await browser.newContext({serviceWorkers:"block",viewport:{width:1320,height:900}});
const errors=[];
await context.routeWebSocket("**/*", ws=>{errors.push("unexpected websocket");ws.close();});
await context.route("**/*", route=>{
  const url=new URL(route.request().url());
  if (url.hostname==="fonts.googleapis.com") return route.fulfill({contentType:"text/css",body:""});
  if(url.origin!==host) {errors.push("unexpected request: "+url.hostname);return route.abort();}
  const key=files.has(url.pathname)?url.pathname:"/index.html";
  const contentType=key.endsWith("css")?"text/css":key.endsWith(".js")?"text/javascript":"text/html";
  return route.fulfill({body:files.get(key),contentType,headers});
});
const page = await context.newPage();
page.setDefaultTimeout(5500);
page.on("pageerror",e=>errors.push(e.message));
page.on("console",m=>{if(m.type()==="error")errors.push(m.text().slice(0,160));});
const text=()=>page.locator("body").innerText();
const signedOut=()=>page.locator("input[type=email]").first().waitFor();
const visible=async str=>page.getByText(str,{exact:false}).first().waitFor();
const nav=async path=>page.locator('nav a[href="'+path+'"]').click();
const button=name=>page.getByRole("button",{name,exact:true});
const login=async (name)=>{
  await signedOut();
  await page.locator("input[type=email]").fill(name+"@example.invalid");
  await page.locator("input[type=password]").fill("fixture-only");
  await page.locator(".login-form button.primary-btn").click();
};
const state=()=>page.evaluate(()=>window.fixture.writes);
const logout=async()=>{await page.locator('[title="Sign out"]').click();await signedOut();};
try {
  await page.goto(host+"/users");
  await login("missing");await visible("Sign-in failed");
  assert.doesNotMatch(await text(),/PRIVATE_FIXTURE/);
  await login("inactive");await visible("inactive or unavailable");
  assert.equal(await page.evaluate(()=>window.fixture.requests),0);
  console.log("PASS generic sign-in errors and inactive staff blocked before private reads");
  await login("enrolled");await visible("Authenticator code");
  assert.equal(await page.evaluate(()=>window.fixture.requests),0);
  await page.locator('input[autocomplete="one-time-code"]').fill("000000");
  await button("Verify").click();await visible("Verification failed");
  await page.locator('input[autocomplete="one-time-code"]').fill("123456");
  await button("Verify").click();await visible("Create telecaller account");
  console.log("PASS enrolled admin challenge and retry");
  await page.getByLabel("Employee full name").fill("Test Employee");
  await page.getByLabel("Email address").fill("staff@example.invalid");
  await page.getByLabel("Temporary password").fill("alllowercase");
  await button("Create telecaller account").click();await visible("Use 12");
  assert.equal((await state()).length,0);
  await page.getByLabel("Temporary password").fill("Fixture-Only42!");
  await button("Create telecaller account").click();await visible("Too many requests");
  assert.doesNotMatch(await text(),/PRIVATE_FIXTURE/);
  console.log("PASS staff password policy and safe throttling feedback");
  for(const path of ["/","/leads","/callbacks","/team","/reports","/yesterday-report","/assignment"]){
    await nav(path); await page.waitForURL(host+path);
  }
  await page.evaluate(()=>window.fixture.failAssignment=true);
  const row=page.locator("tr").filter({hasText:"first synthetic"});
  await row.locator("select").selectOption("second");await row.locator("button").click();
  await visible("Could not assign");
  assert.doesNotMatch(await text(),/PRIVATE_FIXTURE/);
  assert.deepEqual((await state()).slice(1).map(w=>w.name),["assign_lead"]);
  await page.evaluate(()=>window.fixture.failAssignment=false);
  await row.locator("button").click();await visible("Lead assignment saved");
  console.log("PASS all admin routes, no fallback on assignment errors and safe retry");
  await logout();await login("first");
  await visible("first synthetic");await page.waitForURL(host+"/");
  assert.doesNotMatch(await text(),/second synthetic|Team Performance|Manage Users|Lead Assignment/);
  for(const path of ["/team","/users","/assignment","/yesterday-report"]){
    await page.evaluate(p=>{history.pushState(null,"",p);window.dispatchEvent(new PopStateEvent("popstate"));},path);
    await page.waitForURL(host+"/");
  }
  await page.evaluate(()=>window.fixture.send());
  await page.locator('button[aria-label="Notifications"]').click();
  await visible("New lead assigned");
  assert.doesNotMatch(await text(),/PRIVATE_FIXTURE/);
  const desktop=await page.evaluate(()=>window.fixture.desktop);
  assert.equal(desktop.length,1);assert.doesNotMatch(JSON.stringify(desktop),/PRIVATE_FIXTURE/);
  await page.locator(".notification-open").first().click();
  await visible("Lead details");
  assert.equal(await page.locator(".modal").getByLabel("Assign to").count(),0);
  await page.locator(".modal").getByLabel("Status").selectOption("interested");
  await button("Save lead changes").click();await page.waitForURL(host+"/leads");
  assert.deepEqual((await state()).at(-1),{table:"leads",data:{status:"interested"}});
  await page.locator("tr.clickable").first().click();
  await page.getByLabel("Call notes").fill("Synthetic follow-up");
  await button("Save call record").click();await page.waitForURL(host+"/leads");
  assert.equal((await state()).at(-1).name,"record_lead_call");
  console.log("PASS role guards, private alerts, link to lead, status-only save and call logging");
  await nav("/reports"); await visible("first synthetic");
  await page.evaluate(()=>{window.fixture.pause=true;window.fixture.send();});
  await page.waitForFunction(()=>Boolean(window.fixture.resume));
  await page.evaluate(()=>{window.fixture.pause=false;window.fixture.failData=true;window.fixture.loginAs("second");});
  await visible("Could not load current records");
  assert.doesNotMatch(await text(),/first synthetic|Download daily/);
  await page.evaluate(()=>{window.fixture.failData=false;window.fixture.resume();});
  await button("Retry").click();await visible("second synthetic");
  assert.doesNotMatch(await text(),/first synthetic/);
  const download=page.waitForEvent("download");
  await page.getByText("Download daily Excel-compatible CSV").click();
  const csv=readFileSync(await (await download).path(),"utf8");
  assert.match(csv,/second notes/);assert.doesNotMatch(csv,/first notes|first synthetic/);
  console.log("PASS late result, account switch, failed refresh, retry and isolated CSV");
  await page.evaluate(()=>window.fixture.deactivate());await visible("inactive or unavailable");
  assert.doesNotMatch(await text(),/synthetic/);
  await login("first");await visible("first synthetic");
  await page.evaluate(()=>{localStorage.setItem("sb-crm-activity:first",String(Date.now()-16*60000));window.dispatchEvent(new Event("focus"));});
  await visible("15 minutes of inactivity");
  assert.doesNotMatch(await text(),/synthetic/);
  console.log("PASS deactivation on focus and shared browser idle timeout");
  await login("admin");await nav("/users");
  await button("Set up authenticator").click();
  await visible("OFFLINE-SETUP-ONLY");
  await page.getByLabel("Six-digit code").fill("123456");
  await button("Confirm setup").click();await visible("Authenticator sign-in is enabled");
  assert.doesNotMatch(await text(),/OFFLINE-SETUP-ONLY/);
  assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes("OFFLINE-SETUP-ONLY")),false);
  console.log("PASS local enrollment UI clears the setup key");
  assert.deepEqual(errors,[]);
  console.log("PASS enforced headers with no CSP errors, uncaught exceptions or external requests");
} catch(e) {
  console.error((await text()).slice(0,420),errors);
  throw e;
} finally { await browser.close(); }
