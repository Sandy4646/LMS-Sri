// In-memory Supabase adapter loaded only by the local browser test's Vite alias.
export const isSupabaseConfigured = true;
const created_at = new Date().toISOString();
const accounts = Object.fromEntries(["admin","first","second","inactive","enrolled"].map(id => [id, {
  id, full_name:"Test "+id, is_active:id!=="inactive", role:["admin","enrolled"].includes(id)?"admin":"telecaller"
}]));
const patients = ["first","second"].map((owner,n)=>({
  id:"id-"+owner, lead_code:"SB-"+n, patient_name:owner+" synthetic", status:"assigned", priority:"medium",
  city:"Test city", condition:"Sample", source:"Test", next_follow_up_at:null, mobile:"900000000"+n, assigned_to:owner, created_at
}));
const calls=patients.map(p=>({lead_id:p.id, employee_id:p.assigned_to, created_at, outcome:"No answer", notes:p.assigned_to+" notes"}));
let listener, notice, eventNumber=0;
const state = window.fixture = {
  user:null, writes:[], desktop:[], loginAs(id) {
    state.user = accounts[id];
    listener(id?"SIGNED_IN":"SIGNED_OUT",id?{user:state.user}:null);
  },
  send() { notice({new:{id:"new-"+(++eventNumber),user_id:state.user.id,lead_id:patients[0].id,created_at,title:"New lead assigned",body:"PRIVATE_FIXTURE"}}); },
  deactivate() {state.user.is_active=false;window.dispatchEvent(new Event("focus"));},
  failAssignment:false, failData:false, mfa:false, pause:false, requests:0
};
window.Notification = class {
  static permission="granted";
  constructor(title,opts) {state.desktop.push({title,...opts});}
};
const error={message:"PRIVATE_FIXTURE",code:"UNKNOWN"};
const ok=(data=null)=>({data,error:null});
export const supabase={
  auth: {
    onAuthStateChange(cb) {listener=cb;cb("INITIAL_SESSION",null);return {data:{subscription:{unsubscribe(){}}}};},
    async signInWithPassword({email}) {
      if (!accounts[email.split('@')[0]]) return {data:{},error};
      state.loginAs(email.split('@')[0]);
      return ok({user:state.user});
    },
    async signOut(){state.loginAs(null);return ok();},
    async getUser(){return ok({user:{...state.user,factors:state.user.id==="enrolled"?[{id:"one",factor_type:"totp",status:"verified"}]:[]}});},
    mfa:{
      async enroll(){return ok({id:"fixture",totp:{secret:"OFFLINE-SETUP-ONLY"}});},
      async getAuthenticatorAssuranceLevel(){return ok({currentLevel:state.mfa?"aal2":"aal1"});},
      async challengeAndVerify({code}){state.mfa=code==="123456";return state.mfa?ok():{error};}
    }
  },
  functions: {async invoke(endpoint,{body}) {
    if(body.action==="list_users") return ok({users:[]});
    state.writes.push({endpoint,action:body.action});
    return {error:{context:Response.json({code:"RATE_LIMITED",error:"PRIVATE_FIXTURE"})}};
  }},
  channel() {return {on(_type,_params,fn){notice=fn;return this;},subscribe(){return this;}};},
  removeChannel(){},
  async rpc(name,params) {
    state.writes.push({name,params});
    if(name==="assign_lead" && state.failAssignment) return {error};
    return ok();
  },
  from(table){
    const identity=state.user;
    const admin=identity?.role==="admin";
    const visible=patients.filter(p=>admin || p.assigned_to===identity?.id);

    return {
      abortSignal(){return this;},select(){return this;},eq(){return this;},is(){return this;},order(){return this;},
      maybeSingle(){return ok({...identity});},single(){return ok({id:"id-first"});},
      update(data){state.writes.push({table,data});return this;},
      insert(data){state.writes.push({table,data});return ok();},
      limit(){return ok([{id:"old",user_id:identity.id,lead_id:visible[0]?.id,created_at,title:"PRIVATE_FIXTURE",body:"PRIVATE_FIXTURE"}]);},
      async range(){
        state.requests++;
        if(state.pause && table==="leads") await new Promise(resolve=>{ state.resume=resolve; });
        if(state.failData && table==="leads") return {error};
        if(table==="profiles") return ok(admin?Object.values(accounts).filter(p=>p.is_active):[identity]);
        if(table==="leads") return ok(visible);
        if(table==="call_logs") return ok(calls.filter(c=>admin||c.employee_id===identity?.id));
        return ok([]);
      }
    };
  }
};
