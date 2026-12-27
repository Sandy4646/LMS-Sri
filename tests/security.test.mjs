import test from "node:test";
import assert from "node:assert/strict";
import { messageFor, staffError, alertText } from "../src/lib/messages.ts";
import { isStrongPassword } from "../supabase/functions/_shared/admin-policy.ts";
test("Creation and reset share boundaries and reject whitespace-only symbols",()=>{
  const valid = "Aa2!abcdefgh";
  assert.equal(isStrongPassword(valid),true);
  assert.equal(isStrongPassword(valid+"a".repeat(116)),true);
  for (const input of [null, {}, valid.slice(1),valid+"a".repeat(117),"Aa2 abcdefgh","Aa2!abcde\ngh",valid.toLowerCase()]) {
    assert.equal(isStrongPassword(input),false);
  }
});
test("UI displays safe error codes only, including legacy service responses",()=>{
  for(const code of ["constructor","__proto__","unknown",null,{}, "INTERNAL_ERROR"]){
    const err=staffError({code,error:"PRIVATE",request_id:"PRIVATE"});
    assert.doesNotMatch(messageFor(err,"retry"),/PRIVATE/);
  }
  assert.match(staffError({code:"RATE_LIMITED"}).message,/Too many/);
  assert.equal(messageFor(Error("PRIVATE"),"retry"),"retry");
  assert.match(messageFor({code:"42501",message:"PRIVATE"},"retry"),/Access denied/);
});
test("Only allowlisted alert copy is displayed",()=>{
  for(const title of ["PRIVATE",null,"New lead assigned","Lead updated","Follow-up scheduled"]) {
    assert.doesNotMatch(JSON.stringify(alertText(title)),/PRIVATE/);
  }
});
test("Build guard rejects private key configuration without echoing it",async()=>{
  const {checkPublicSettings}=await import("../vite.config.ts");
  const example="sb_secret_only_an_offline_fixture";
  assert.throws(()=>checkPublicSettings({VITE_SUPABASE_ANON_KEY:example}),e=>!e.message.includes(example));
  assert.throws(()=>checkPublicSettings({VITE_SUPABASE_SERVICE_ROLE_KEY:"placeholder"}));
  checkPublicSettings({VITE_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_fixture"});
});

test("Both Edge locks use the same verified package versions and digests as the npm tree", async()=>{
  const {readFileSync}=await import("node:fs");
  const read = f=>JSON.parse(readFileSync(new URL("../"+f,import.meta.url)));
  const root=read("package-lock.json").packages;
  const first=read("supabase/functions/admin-create-user/deno.lock");
  assert.deepEqual(first,read("supabase/functions/admin-user-management/deno.lock"));
  for(const [spec,meta] of Object.entries(first.npm)) {
    const index=spec.lastIndexOf("@");
    const entry=root["node_modules/"+spec.slice(0,index)];
    assert.equal(entry.version,spec.slice(index+1));
    assert.equal(entry.integrity,meta.integrity);
  }
});
