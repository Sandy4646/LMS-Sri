import assert from "node:assert/strict";
import test from "node:test";
import { inboxList } from "../src/lib/notificationList.ts";

const row = {id:"01",user_id:"caller",lead_id:"lead",title:"New lead assigned",
  body:"PRIVATE",read_at:null,created_at:"2026-12-26T08:00:00Z"};

test("Overlapping snapshots, repeated deliveries and a delayed read receipt",()=>{
  const read = {...row,read_at:"2026-12-26T08:05:00Z"};
  const list = inboxList("caller",[row,read,row],[]);
  assert.equal(list.length,1);
  assert.equal(list[0].read_at,read.read_at);
  assert.deepEqual(inboxList("caller",[row],list),list);
  assert.doesNotMatch(JSON.stringify(list),/PRIVATE/);
});
test("Foreign and no longer visible alerts are removed by a fresh snapshot",()=>{
  const previous = inboxList("caller",[row],[]);
  assert.deepEqual(inboxList("caller",[{...row,user_id:"other"}],previous),[]);
  assert.deepEqual(inboxList("caller",[],previous),[]);
});
test("Repeated assignments to the same lead stay distinct, with the latest 50 in order",()=>{
  const events = Array.from({length:55},(_,idx)=>({...row,id:String(idx).padStart(2,"0")}));
  const latest = {...row,id:"00",created_at:"2026-12-26T09:00:00Z"};
  const list = inboxList("caller",[...events,latest],[]);
  assert.equal(list.length,50);
  assert.deepEqual(list.slice(0,3).map(n=>n.id),["00","54","53"]);
  assert.equal(list.at(-1).id,"06");
});
