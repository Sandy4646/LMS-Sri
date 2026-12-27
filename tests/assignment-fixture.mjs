// Test-only Vite alias. Auth and Realtime transport are simulated. Browser
// queries use the authenticated role on the single in-memory PostgreSQL DB.
export const isSupabaseConfigured = true;
const ok = (data) => ({ data, error: null });
let listener, channel;
const fixture = window.fixture = {
  desktop: [],
  emit(row) {
    if (channel?.spec.table !== "notifications" || channel.spec.schema !== "public" ||
        !["INSERT","*"].includes(channel.spec.event) ||
        channel.spec.filter !== "user_id=eq." + row.user_id)
      throw new Error("Expected a recipient-filtered notification subscription");
    channel.receive({eventType: "INSERT", new: row, old: {}});
  },
  status(value) {
    if (!channel?.status) throw new Error("Subscription status callback missing");
    channel.status(value, value==="CHANNEL_ERROR" ? new Error("Network PRIVATE_FIXTURE") : undefined);
  }
};
window.Notification = class {
  static permission = "granted";
  constructor(title, options) { fixture.desktop.push({title, ...options}); fixture.openDesktop = ()=>this.onclick(); }
  close() {}
};
const user = {id: window.fixtureUser, factors: []};
export const supabase = {
  auth: {
    onAuthStateChange(cb) {
      listener = cb;
      cb("INITIAL_SESSION", null);
      return {data:{subscription:{unsubscribe(){}}}};
    },
    async signInWithPassword() { listener("SIGNED_IN", {user}); return ok({user}); },
    async getUser() { return ok({user}); },
    async signOut() { listener("SIGNED_OUT", null); return ok(null); },
  },
  channel() {
    return {
      on(_type, spec, receive) { Object.assign(this, {spec, receive}); return this; },
      subscribe(status) {
        channel = this;
        this.status = status;
        status?.("SUBSCRIBED");
        return this;
      }
    };
  },
  removeChannel(current) { if (current === channel) channel = undefined; },
  async rpc(name, args) { return ok(await window.fixtureRequest({name, args})); },
  from(table) {
    const req = {table, filters:{}};
    return {
      select() { return this; }, order() { return this; }, abortSignal() { return this; },
      eq(field,val) { req.filters[field]=val; return this; },
      is(field,val) { return this.eq(field,val); },
      limit(n) { req.limit=n; return this; },
      range(from,to) { req.limit=to-from+1; return this; },
      maybeSingle() { req.single=true; return this; },
      single() { return this.maybeSingle(); },
      update(values) { req.values=values; return this; },
      then(resolve,reject) { return window.fixtureRequest(req).then(data=>resolve(ok(data)),reject); }
    };
  }
};
