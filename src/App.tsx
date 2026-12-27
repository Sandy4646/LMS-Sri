import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import {
  Activity, Bell, CalendarClock, ChartNoAxesCombined, ChevronDown, CircleHelp,
  ClipboardList, Command, Download, LayoutDashboard, LogOut, Menu, Plus,
  Search, Settings, ShieldCheck, Users, X, PhoneCall, UserRound, Filter, KeyRound, Trash2, RefreshCw, Mail
} from "lucide-react";
import { supabase, isSupabaseConfigured } from "./lib/supabase";
import { assignLead, createLead, getLeads, getProfiles, logCall, updateLead, getCallLogs, getLeadAssignments, getNotifications, markNotificationRead, markAllNotificationsRead } from "./lib/data"; /* NEW */
import type { Lead, Profile, LeadStatus } from "./types";
import { AdminMfaSetup } from "./AdminMfaSetup";
import { inboxList, reportInboxError, type InboxItem, type InboxRow } from "./lib/notificationList";
import { SessionGate } from "./SessionGate";
import { messageFor, staffError, alertText, UserNotice } from "./lib/messages";
import { isStrongPassword, passwordMessage } from "../supabase/functions/_shared/admin-policy";
import { statusLabels } from "./types";

const demoPeople: Profile[] = [
  {id:"demo-akshaya",full_name:"Akshaya",role:"telecaller",is_active:true},
  {id:"demo-sudha",full_name:"Sudha",role:"telecaller",is_active:true},
  {id:"demo-sravanthi",full_name:"Sravanthi",role:"telecaller",is_active:true},
  {id:"demo-shobha",full_name:"Shobha",role:"telecaller",is_active:true},
  {id:"demo-fatima",full_name:"Fatima",role:"telecaller",is_active:true}
];
const demoLeads: Lead[] = [
  {id:"1",lead_code:"SB-1001",patient_name:"Ravi Kumar",mobile:"98XXXXXX21",city:"Hyderabad",condition:"Psoriasis",source:"Website",status:"no_answer",priority:"high",assigned_to:"demo-akshaya",created_at:new Date().toISOString(),next_follow_up_at:new Date(Date.now()+3600000).toISOString(),notes:"Requested a call after 11 AM."},
  {id:"2",lead_code:"SB-1002",patient_name:"Lakshmi",mobile:"97XXXXXX42",city:"Vijayawada",condition:"Psoriasis",source:"Facebook Ads",status:"interested",priority:"medium",assigned_to:"demo-sudha",created_at:new Date(Date.now()-86400000).toISOString(),next_follow_up_at:null,notes:"Asked about consultation."},
  {id:"3",lead_code:"SB-1003",patient_name:"Mahesh",mobile:"99XXXXXX18",city:"Hyderabad",condition:"Eczema",source:"Instagram Ads",status:"appointment_confirmed",priority:"high",assigned_to:"demo-sravanthi",created_at:new Date(Date.now()-172800000).toISOString(),next_follow_up_at:null,notes:"Appointment confirmed."},
  {id:"4",lead_code:"SB-1004",patient_name:"Anitha",mobile:"96XXXXXX57",city:"Bengaluru",condition:"Psoriasis",source:"Referral",status:"follow_up_scheduled",priority:"low",assigned_to:"demo-shobha",created_at:new Date(Date.now()-259200000).toISOString(),next_follow_up_at:new Date(Date.now()+86400000).toISOString(),notes:"Follow up tomorrow."},
  {id:"5",lead_code:"SB-1005",patient_name:"Suresh",mobile:"95XXXXXX64",city:"Visakhapatnam",condition:"Vitiligo",source:"Google Ads",status:"new",priority:"medium",assigned_to:null,created_at:new Date().toISOString(),next_follow_up_at:null,notes:""}
];
type CallRecord = {lead_id:string; outcome:string; notes:string; follow_up_at:string|null; created_at:string};
const istDateKey = (value: string | Date = new Date()) => { const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value)); return `${parts.find(p=>p.type==="year")?.value}-${parts.find(p=>p.type==="month")?.value}-${parts.find(p=>p.type==="day")?.value}`; }; /* FIXED: all day boundaries use stable IST date keys. */
const istYesterdayKey = () => { const now = new Date(); const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now); const y = Number(parts.find(p=>p.type==="year")?.value); const m = Number(parts.find(p=>p.type==="month")?.value); const d = Number(parts.find(p=>p.type==="day")?.value); return new Date(Date.UTC(y,m-1,d-1,12)).toISOString().slice(0,10); }; /* NEW */
const istGreeting = (date = new Date()) => { const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(date)); return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"; }; /* FIXED */
const fmt = (v:string) => new Date(v).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});
const shortDate = (v:string) => new Date(v).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
function Badge({status}:{status:LeadStatus}) { return <span className={`badge badge-${status}`}>{statusLabels[status]}</span>; }

export default function App() {
  return <SessionGate
    login={(error, onDemo) => <Login error={error} onDemo={onDemo} />}
    workspace={(profile, signOut) => <Workspace profile={profile} signOut={signOut} />}
  />;
}

function Workspace({profile,signOut}:{profile: Profile|null; signOut:()=>void}) {
  const navigate = useNavigate();
  const userId = profile?.id;
  const demo = !supabase && !profile;
  const request = useRef(0);
  const [ready,setReady] = useState(demo);
  const [leads,setLeads] = useState<Lead[]>(isSupabaseConfigured ? [] : demoLeads);
  const [people,setPeople] = useState<Profile[]>(isSupabaseConfigured ? [] : demoPeople);
  const [callLogs,setCallLogs] = useState<any[]>([]);
  const [assignments,setAssignments] = useState<any[]>([]); /* NEW */
  const [notifications,setNotifications] = useState<InboxItem[]>([]); /* NEW */
  const [notificationsOpen,setNotificationsOpen] = useState(false); /* NEW */
  const [notificationMessage,setNotificationMessage] = useState(""); /* NEW */
  const [clock,setClock] = useState(new Date()); /* FIXED: greeting refreshes without page reload. */
  const [loading,setLoading] = useState(false);
  const [authError,setAuthError] = useState("");
  const [mobileNav,setMobileNav] = useState(false);

  async function refresh() {
    if (!supabase || demo) return;
    const ticket = ++request.current;
    setLoading(true);
    try {
      const [l,p,c,a] = await Promise.all([getLeads(), getProfiles(), getCallLogs(), getLeadAssignments()]);
      if (ticket !== request.current) return;
      setLeads(l); setPeople(p); setCallLogs(c); setAssignments(a);
      setReady(true); setAuthError("");
    } catch {
      if (ticket !== request.current) return;
      setLeads([]); setPeople([]); setCallLogs([]); setAssignments([]);
      setReady(false); setAuthError("Could not load current records. Please retry.");
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [userId]);
  useEffect(() => { const timer = window.setInterval(() => setClock(new Date()), 30000); return () => window.clearInterval(timer); }, []); /* FIXED */
  const [liveWarning, setLiveWarning] = useState(false);
  const [fetchWarning, setFetchWarning] = useState(false);
  useEffect(() => {
    if (!userId || !supabase) return;
    const client = supabase;
    const recipient = userId;
    let active = true;
    let pending: AbortController | undefined;
    let arrivals: InboxRow[] = [];
    let refreshTimer: number | undefined;
    let focusTimer: number | undefined;
    let reconnectTimer: number | undefined;
    let channel: ReturnType<typeof client.channel> | undefined;
    let known = new Set<string>();
    let hydrated = false;

    function scheduleLeadRefresh() {
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        if (active) void refresh();
      }, 250);
    }
    async function reload() {
      if (!active) return;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      arrivals = [];
      try {
        const rows = await getNotifications(recipient, controller.signal);
        if (!active || controller.signal.aborted) return;
        const snapshot = [...rows, ...arrivals].filter(n => n.user_id === recipient);
        const ids = new Set(snapshot.map(n => n.id));
        if (hydrated && (ids.size !== known.size || snapshot.some(n => !known.has(n.id)))) {
          scheduleLeadRefresh();
        }
        known = ids;
        hydrated = true;
        setNotifications(old => inboxList(recipient, snapshot, old));
        setFetchWarning(false);
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        reportInboxError("FETCH_FAILED", error);
        setFetchWarning(true);
      } finally {
        if (pending === controller) { pending = undefined; arrivals = []; }
      }
    }
    function receive(row: InboxRow) {
      if (!active || row.user_id !== userId || !row.id) return;
      if (pending) arrivals.push(row);
      if (known.has(row.id)) return;
      known.add(row.id);
      setNotifications(old => inboxList(recipient, [row, ...old], old));
      scheduleLeadRefresh();
      if ("Notification" in window && Notification.permission === "granted") {
        const copy = alertText(row.title);
        try {
          const desktop = new Notification(copy.title, {body:copy.body, tag:row.id});
          desktop.onclick = () => {
            desktop.close();
            if (!active) return;
            window.focus();
            openNotification(row, true);
          };
        } catch { setNotificationMessage("Desktop alerts are unavailable. In-app alerts are still active."); }
      }
    }
    function subscribe() {
      if (!active) return;
      try {
        channel = client.channel(`sb-notifications-${userId}`, {
          config: {postgres_changes_options: {wait:true}},
        });
        channel.on("postgres_changes", {
          event:"INSERT", schema:"public", table:"notifications", filter:`user_id=eq.${userId}`
        }, payload => receive(payload.new as InboxRow)).subscribe((status,error) => {
          if (!active) return;
          if (status === "SUBSCRIBED") {
            window.clearTimeout(reconnectTimer);
            setLiveWarning(false);
            void reload(); // Cover the gap during initial connection or reconnection.
            return;
          }
          setLiveWarning(true);
          reportInboxError(status, error);
          // The SDK retries errors/timeouts itself. A closed channel needs a new join.
          if (status === "CLOSED") {
            window.clearTimeout(reconnectTimer);
            reconnectTimer = window.setTimeout(subscribe, 3000);
          }
        });
      } catch (error) {
        reportInboxError("SUBSCRIBE_FAILED", error);
        setLiveWarning(true);
      }
    }
    function refocus() {
      if (document.hidden) return;
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(reload, 60);
    }
    void reload();
    subscribe();
    const poll = window.setInterval(reload, 30_000);
    window.addEventListener("focus", refocus);
    window.addEventListener("online", refocus);
    document.addEventListener("visibilitychange", refocus);
    return () => {
      active = false;
      pending?.abort();
      window.clearInterval(poll);
      window.clearTimeout(refreshTimer);
      window.clearTimeout(focusTimer);
      window.clearTimeout(reconnectTimer);
      window.removeEventListener("focus", refocus);
      window.removeEventListener("online", refocus);
      document.removeEventListener("visibilitychange", refocus);
      if (channel) void client.removeChannel(channel);
    };
  }, [userId]);
  function openNotification(row: InboxRow, fromDesktop = false) {
    if (row.user_id !== userId) return;
    if (!row.read_at) void readNotification(row.id);
    setNotificationsOpen(false);
    if (row.lead_id) {
      if (fromDesktop || !visibleLeads.some(l=>l.id===row.lead_id)) void refresh();
      navigate(`/leads/${row.lead_id}`);
    }
  }
  async function readNotification(id: string) { try { await markNotificationRead(id); setNotifications(old => old.map(n => n.id === id ? { ...n, read_at: new Date().toISOString() } : n)); } catch (e:any) { setNotificationMessage("Could not mark notification as read."); } }
  async function readAllNotifications() { /* NEW */
    if (!userId) return;
    try { await markAllNotificationsRead(userId); setNotifications(old => old.map(n => ({ ...n, read_at: n.read_at ?? new Date().toISOString() }))); }
    catch (e:any) { setNotificationMessage("Could not mark all notifications as read."); }
  }
  async function enableDesktopNotifications() {
    if (!("Notification" in window)) { setNotificationMessage("This browser does not support desktop notifications. In-app notifications remain available."); return; }
    if (!window.isSecureContext) { setNotificationMessage("Desktop notifications require HTTPS or localhost. In-app notifications remain available."); return; }
    try {
      const permission = await Notification.requestPermission();
      setNotificationMessage(permission === "granted" ? "Desktop notifications enabled." : permission === "denied" ? "Notification permission is blocked. Allow notifications for this site in your browser settings." : "Notification permission was not granted.");
    } catch (e:any) { setNotificationMessage("Could not request notification permission. In-app notifications remain available."); }
  }

  const isAdmin = demo || profile?.role === "admin";
  const visibleLeads = useMemo(() => isAdmin ? leads : leads.filter(l=>l.assigned_to===profile?.id),[leads,isAdmin,profile]);
  if (!ready && !demo) return <div className="center-screen">
    {authError ? <><p role="alert">{authError}</p><button className="primary-btn" onClick={()=>void refresh()} disabled={loading}>Retry</button></>
      : <><div className="loader"/><p>Loading current records…</p></>}
    <button className="secondary-btn" onClick={signOut}>Sign out</button>
  </div>;
  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav?"sidebar-open":""}`}>
      <div className="brand"><div className="brand-mark">SB</div><div><strong>Sri Bhaskara</strong><small>Lead Management</small></div><button className="icon-btn mobile-close" onClick={()=>setMobileNav(false)}><X size={18}/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>
        <NavLink to="/" end onClick={()=>setMobileNav(false)}><LayoutDashboard size={18}/> Dashboard</NavLink>
        <NavLink to="/leads" onClick={()=>setMobileNav(false)}><ClipboardList size={18}/> All Leads <span className="nav-count">{visibleLeads.length}</span></NavLink>
        {isAdmin && <NavLink to="/assignment" onClick={()=>setMobileNav(false)}><Users size={18}/> Lead Assignment</NavLink>}
        <NavLink to="/callbacks" onClick={()=>setMobileNav(false)}><CalendarClock size={18}/> Callbacks</NavLink>
        {isAdmin && <NavLink to="/team" onClick={()=>setMobileNav(false)}><UserRound size={18}/> Team Performance</NavLink>}
        {isAdmin && <NavLink to="/users" onClick={()=>setMobileNav(false)}><Users size={18}/> Manage Users</NavLink>}
        <NavLink to="/reports" onClick={()=>setMobileNav(false)}><ChartNoAxesCombined size={18}/> Reports</NavLink>
        {isAdmin && <NavLink to="/yesterday-report" onClick={()=>setMobileNav(false)}><CalendarClock size={18}/> Daily Call Report</NavLink>}
      </nav>
      <div className="sidebar-bottom"><div className="help-card"><CircleHelp size={18}/><div><b>Need help?</b><small>Contact your CRM administrator.</small></div></div><div className="sidebar-user"><div className="avatar">{(demo?"AD":profile?.full_name?.slice(0,2)??"SB").toUpperCase()}</div><div className="user-meta"><b>{demo?"Demo Admin":profile?.full_name}</b><small>{demo?"Administrator":profile?.role}</small></div><button className="icon-btn" title="Sign out" onClick={signOut}><LogOut size={17}/></button></div></div>
    </aside>
    {mobileNav && <div className="scrim" onClick={()=>setMobileNav(false)}/>}
    <main className="main-area">
      <header className="topbar"><button className="icon-btn mobile-menu" onClick={()=>setMobileNav(true)}><Menu/></button><div className="breadcrumb">Sri Bhaskara <span>/</span> <b>CRM Workspace</b></div><div className="top-actions"><span className="live-dot"/> <span className="today">{clock.toLocaleDateString("en-IN",{weekday:"short",day:"2-digit",month:"short",timeZone:"Asia/Kolkata"})}</span><div className="notification-wrap"><button className="icon-btn notification" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={18}/>{notifications.some(n=>!n.read_at)&&<span className="notification-count">{notifications.filter(n=>!n.read_at).length>99?"99+":notifications.filter(n=>!n.read_at).length}</span>}</button>{notificationsOpen&&<div className="notification-panel"><div className="notification-panel-head"><b>Notifications ({notifications.filter(n=>!n.read_at).length} unread)</b><div className="notification-actions"><button className="text-link" onClick={()=>void readAllNotifications()} disabled={!notifications.some(n=>!n.read_at)}>Mark all as read</button><button className="text-link" onClick={enableDesktopNotifications}>Enable desktop alerts</button></div></div>{fetchWarning ? <p className="notification-message" role="status">Could not reload notifications. Retrying automatically.</p> : liveWarning && <p className="notification-message" role="status">Live alerts are paused. Checking every 30 seconds.</p>}{notificationMessage&&<p className="notification-message">{notificationMessage}</p>}{notifications.length?notifications.map(n=><div className={`notification-item ${n.read_at?"read":"unread"}`} key={n.id}><button type="button" className="notification-open" onClick={()=>openNotification(n)}><b>{n.title}</b><p>{n.body??""}</p><small>{fmt(n.created_at)}</small></button>{!n.read_at&&<button className="text-link" onClick={()=>void readNotification(n.id)}>Mark read</button>}</div>):<div className="empty-state">No notifications yet.</div>}</div>}</div><div className="avatar small">{(demo?"AD":profile?.full_name?.slice(0,2)??"SB").toUpperCase()}</div></div></header>
      {demo && <div className="demo-banner"><ShieldCheck size={16}/> Preview mode: sample data only. Connect Supabase and sign in to use real patient records. <button onClick={signOut}>Exit preview</button></div>}
      {authError && <div className="error-banner">{authError}<button onClick={()=>setAuthError("")}>Dismiss</button></div>}
      <div className="page-wrap">
        <Routes>
          <Route path="/" element={<Dashboard leads={visibleLeads} people={people} isAdmin={isAdmin} loading={loading} greeting={`${istGreeting(clock)}, ${demo ? "Admin" : profile?.full_name?.split(" ")[0] ?? "there"}`}/>}/>
          <Route path="/leads/:leadId?" element={<LeadsPage loading={loading} leads={visibleLeads} people={people} isAdmin={isAdmin} onRefresh={refresh} onCreate={async v=>{if(demo){setLeads(old=>[{...v,id:String(Date.now()),lead_code:"SB-DEMO-"+Date.now().toString().slice(-4),status:"new",assigned_to:null,created_at:new Date().toISOString(),next_follow_up_at:null},...old]);return;} await createLead(v);await refresh();}} onUpdate={async(id,p)=>{if(demo){setLeads(old=>old.map(l=>l.id===id?{...l,...("assigned_to" in p?{status:p.assigned_to?"assigned":"new"}:{}),...p}:l));return;}const reassigned = isAdmin && Object.prototype.hasOwnProperty.call(p, "assigned_to");
            if (reassigned) await assignLead(id, p.assigned_to ?? null);
            if (p.status) {
              try { await updateLead(id,p.status); }
              catch (error) {
                if (!reassigned) throw error;
                await refresh();
                throw new UserNotice("Assignment saved. Reopen the lead to retry the status change.");
              }
            }
            await refresh();}} onCall={async v=>{if(demo){setLeads(old=>old.map(l=>l.id===v.lead_id?{...l,status:v.follow_up_at?"follow_up_scheduled":v.outcome==="No answer"?"no_answer":v.outcome==="Interested"?"interested":"call_attempted",next_follow_up_at:v.follow_up_at}:l));return;}await logCall(v);await refresh();}}/>}/>
          {isAdmin && <Route path="/assignment" element={<AssignmentPage leads={leads} people={people} onAssign={async(id,assigned_to)=>{if(demo){setLeads(old=>old.map(l=>l.id===id?{...l,assigned_to,status:assigned_to?"assigned":"new"}:l));return;}await assignLead(id,assigned_to||null);await refresh();}}/>}/>}
          <Route path="/callbacks" element={<CallbacksPage leads={visibleLeads} people={people}/>}/>
          {isAdmin && <Route path="/team" element={<TeamPage leads={leads} people={people}/>}/>}
          {isAdmin && <Route path="/users" element={<UsersPage people={people} demo={demo} currentUserId={profile?.id??""} onCreated={refresh}/>}/>}
          <Route path="/reports" element={<ReportsPage leads={visibleLeads} people={people} callLogs={callLogs} isAdmin={isAdmin}/>}/>
          {isAdmin && <Route path="/yesterday-report" element={<YesterdayReportPage leads={leads} people={people} callLogs={callLogs} assignments={assignments}/>}/>}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
      <footer className="footer">© {new Date().getFullYear()} Sri Bhaskara Ayurvedic Hospital <span>Internal team workspace</span></footer>
    </main>
  </div>;
}

function Login({onDemo,error}:{onDemo:()=>void;error:string}) {
  const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [busy,setBusy]=useState(false); const [message,setMessage]=useState(error);
  async function submit(e:FormEvent) { e.preventDefault(); if(!supabase){setMessage("Supabase is not configured. Create a .env file beside package.json and add VITE_SUPABASE_URL plus VITE_SUPABASE_ANON_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY), then restart the app.");return;}setBusy(true);setMessage("");try{const {data,error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
    if(data.user && !error){try{localStorage.setItem("sb-crm-activity:"+data.user.id,String(Date.now()));}catch{/* optional */}}
    if(error)setMessage(error.status===429?"Too many sign-in attempts. Please wait and try again.":"Sign-in failed. Check your email and password.");}catch(error:any){setMessage("Unable to sign in. Check your connection and try again.");}finally{setBusy(false);} } /* FIXED: network exceptions no longer leave the sign-in button stuck. */
  return <div className="login-screen"><div className="login-decoration"><div className="decor-circle one"/><div className="decor-circle two"/><div className="login-brand"><div className="brand-mark large">SB</div><h1>Sri Bhaskara</h1><p>Patient enquiry management, made clear.</p></div><div className="login-foot">A secure workspace for your hospital team.</div></div><div className="login-panel"><form className="login-form" onSubmit={submit}><div className="eyebrow">TEAM WORKSPACE</div><h2>Welcome back</h2><p>Sign in to manage your assigned leads and follow-ups.</p><label>Email address<input required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@sribhaskara.com"/></label><label>Password<input required type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password"/></label>{message&&<div className="form-error">{message}</div>}<button className="primary-btn full" disabled={busy}>{busy?"Signing in…":"Sign in"} <span>→</span></button>{!isSupabaseConfigured && <><div className="login-divider"><span>OR</span></div><button type="button" className="secondary-btn full" onClick={onDemo}>Explore sample dashboard</button></>}<small className="login-note">Access is restricted to authorised hospital staff.</small></form></div></div>;
}

function PageHeading({eyebrow,title,subtitle,action}:{eyebrow:string;title:string;subtitle:string;action?:ReactNode}) {return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div>{action}</div>;}
function Dashboard({leads,people,isAdmin,loading,greeting}:{leads:Lead[];people:Profile[];isAdmin:boolean;loading:boolean;greeting:string}) {
  const [dateMode,setDateMode]=useState<"today"|"yesterday"|"custom">("today"); /* NEW */
  const [customDate,setCustomDate]=useState(istDateKey()); /* NEW */
  const [activeCard,setActiveCard]=useState("all"); /* NEW */
  const selectedDate=dateMode==="today"?istDateKey():dateMode==="yesterday"?istYesterdayKey():customDate; /* NEW */
  const selectedLeads=leads.filter(l=>istDateKey(l.created_at)===selectedDate); /* FIXED: use IST calendar date, not all-time records. */
  const now=Date.now();
  const overdueFor=(l:Lead)=>Boolean(l.next_follow_up_at && new Date(l.next_follow_up_at).getTime()<now && !["visited","treatment_started","appointment_confirmed","closed"].includes(l.status)); /* FIXED */
  const unassigned=selectedLeads.filter(l=>!l.assigned_to || String(l.assigned_to).trim()==="" || l.assigned_to==="0"); /* FIXED */
  const assigned=selectedLeads.filter(l=>Boolean(l.assigned_to && String(l.assigned_to).trim()!=="" && l.assigned_to!=="0"));
  const callbacks=selectedLeads.filter(l=>Boolean(l.next_follow_up_at) && !["visited","treatment_started","appointment_confirmed","closed"].includes(l.status));
  const overdue=callbacks.filter(overdueFor);
  const appointments=selectedLeads.filter(l=>l.status==="appointment_confirmed");
  const cards=[
    {key:"all",label:"Total leads",value:selectedLeads.length,icon:ClipboardList,tone:"green",hint:"Created on selected date"},
    {key:"assigned",label:"Assigned leads",value:assigned.length,icon:Users,tone:"blue",hint:"Assigned to a telecaller"},
    {key:"unassigned",label:"Unassigned leads",value:unassigned.length,icon:Users,tone:"amber",hint:"Waiting for assignment"},
    {key:"callbacks",label:"Callbacks pending",value:callbacks.length,icon:CalendarClock,tone:"purple",hint:"Open scheduled follow-ups"},
    {key:"appointments",label:"Appointments",value:appointments.length,icon:PhoneCall,tone:"green",hint:"Appointment confirmed"},
    {key:"overdue",label:"Overdue",value:overdue.length,icon:CalendarClock,tone:"amber",hint:"Past due, still open"}
  ];
  const filtered=activeCard==="all"?selectedLeads:activeCard==="assigned"?assigned:activeCard==="unassigned"?unassigned:activeCard==="callbacks"?callbacks:activeCard==="appointments"?appointments:overdue;
  const recent=filtered.slice().sort((a,b)=>new Date(b.created_at).getTime()-new Date(a.created_at).getTime()).slice(0,8);
  const followups=selectedLeads.filter(l=>l.next_follow_up_at && !["visited","treatment_started","appointment_confirmed","closed"].includes(l.status)).sort((a,b)=>new Date(a.next_follow_up_at!).getTime()-new Date(b.next_follow_up_at!).getTime()).slice(0,5);
  const dateLabel=new Date(`${selectedDate}T12:00:00+05:30`).toLocaleDateString("en-IN",{day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Kolkata"});
  return <><PageHeading eyebrow="OVERVIEW" title={greeting} subtitle={`Patient enquiry overview for ${dateLabel}.`} action={<span className="date-pill"><CalendarClock size={15}/> {dateLabel}</span>}/>
    <section className="panel report-panel dashboard-date-filter"><div className="date-toggle" role="group" aria-label="Dashboard date"><button type="button" className={dateMode==="today"?"active":""} onClick={()=>{setDateMode("today");setActiveCard("all");}}>Today</button><button type="button" className={dateMode==="yesterday"?"active":""} onClick={()=>{setDateMode("yesterday");setActiveCard("all");}}>Yesterday</button><button type="button" className={dateMode==="custom"?"active":""} onClick={()=>{setDateMode("custom");setActiveCard("all");}}>Custom date</button>{dateMode==="custom"&&<input aria-label="Custom dashboard date" type="date" value={customDate} onChange={e=>{setCustomDate(e.target.value);setActiveCard("all");}}/>}</div></section>
    {loading&&<div className="loading-line"/>}
    <div className="stats-grid dashboard-stats">{cards.map(c=><button type="button" className={`stat-card ${activeCard===c.key?"selected":""}`} key={c.key} onClick={()=>setActiveCard(activeCard===c.key?"all":c.key)} aria-pressed={activeCard===c.key}><div className={`stat-icon ${c.tone}`}><c.icon size={19}/></div><div className="stat-label">{c.label}</div><div className="stat-value">{c.value}</div><div className="stat-foot">{c.hint}</div></button>)}</div>
    <div className="content-grid"><section className="panel recent-panel"><div className="panel-head"><div><h3>{activeCard==="all"?"Leads for selected date":cards.find(c=>c.key===activeCard)?.label}</h3><p>{recent.length} shown · {filtered.length} matching leads</p></div><NavLink to="/leads" className="text-link">View all leads →</NavLink></div><LeadTable leads={recent} people={people} compact/></section>
    <section className="panel callback-panel"><div className="panel-head"><div><h3>Follow-up watch</h3><p>Scheduled callbacks for selected date</p></div><CalendarClock size={18} className="muted-icon"/></div>{followups.map(l=><div className="callback-row" key={l.id}><div className="callback-date"><b>{new Date(l.next_follow_up_at!).toLocaleDateString("en-IN",{day:"2-digit",timeZone:"Asia/Kolkata"})}</b><small>{new Date(l.next_follow_up_at!).toLocaleDateString("en-IN",{month:"short",timeZone:"Asia/Kolkata"})}</small></div><div className="callback-info"><b>{l.patient_name}</b><small>{people.find(p=>p.id===l.assigned_to)?.full_name??"Unassigned"} · {new Date(l.next_follow_up_at!).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})}{overdueFor(l)?` · ${Math.max(1,Math.floor((now-new Date(l.next_follow_up_at!).getTime())/86400000))} days overdue`:""}</small></div><span className={overdueFor(l)?"overdue-dot":"upcoming-dot"}/></div>)}{!followups.length&&<div className="empty-state">No callbacks scheduled for this date.</div>}</section></div>
    <section className="panel team-panel"><div className="panel-head"><div><h3>Team snapshot</h3><p>Selected-date assigned lead distribution</p></div><Users size={18} className="muted-icon"/></div><div className="team-list">{people.map(p=>{const n=selectedLeads.filter(l=>l.assigned_to===p.id).length;const pct=selectedLeads.length?Math.round(n/selectedLeads.length*100):0;return <div className="team-line" key={p.id}><div className="person"><div className="avatar">{p.full_name.slice(0,1)}</div><b>{p.full_name}</b></div><div className="bar-track"><div className="bar-fill" style={{width:`${pct}%`}}/></div><b className="team-count">{n} leads</b></div>})}</div></section>
  </>;
}
function LeadTable({leads,people,compact=false,onSelect}:{leads:Lead[];people:Profile[];compact?:boolean;onSelect?:(l:Lead)=>void}) {return <div className="table-wrap"><table><thead><tr><th>Patient / Lead ID</th><th>Contact</th>{!compact&&<th>Assigned to</th>}<th>Status</th><th>Created</th></tr></thead><tbody>{leads.map(l=><tr key={l.id} onClick={()=>onSelect?.(l)} className={onSelect?"clickable":""}><td><b>{l.patient_name}</b><small className="table-sub">{l.lead_code} · {l.city??"Location not added"}</small></td><td>{l.mobile}</td>{!compact&&<td>{people.find(p=>p.id===l.assigned_to)?.full_name??<span className="muted">Unassigned</span>}</td>}<td><Badge status={l.status}/></td><td>{shortDate(l.created_at)}</td></tr>)}</tbody></table>{!leads.length&&<div className="empty-state">No leads found. Add a new lead to get started.</div>}</div>;}
function LeadsPage({leads,people,isAdmin,onCreate,onUpdate,onCall,loading}:{loading:boolean;leads:Lead[];people:Profile[];isAdmin:boolean;onRefresh:()=>void;onCreate:(v:any)=>Promise<void>;onUpdate:(id:string,p:any)=>Promise<void>;onCall:(v:any)=>Promise<void>}) {
  const [query,setQuery]=useState("");const [filter,setFilter]=useState("all");const [showAdd,setShowAdd]=useState(false);const {leadId}=useParams();
  const navigate=useNavigate();
  const selected=leads.find(l=>l.id===leadId);
  const closeLead=()=>navigate("/leads",{replace:true});
  const filtered=leads.filter(l=>(l.patient_name+" "+l.mobile+" "+l.lead_code).toLowerCase().includes(query.toLowerCase())&&(filter==="all"||l.status===filter));
  return <><PageHeading eyebrow="LEAD DATABASE" title="All leads" subtitle="Manage patient enquiries, ownership and calling outcomes." action={isAdmin?<button className="primary-btn" onClick={()=>setShowAdd(true)}><Plus size={16}/> Add new lead</button>:undefined}/><div className="toolbar"><div className="searchbox"><Search size={17}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search name, mobile or lead ID"/></div><div className="select-wrap"><Filter size={15}/><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All statuses</option>{Object.entries(statusLabels).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></div><span className="result-count">{filtered.length} records</span></div><section className="panel"><LeadTable leads={filtered} people={people} onSelect={lead=>navigate("/leads/"+lead.id)}/></section>{leadId&&!selected&&loading&&<p role="status">Loading lead…</p>}{leadId&&!selected&&!loading&&<div className="error-banner">This lead is unavailable.<button onClick={closeLead}>Dismiss</button></div>}{showAdd&&<Modal title="Create new lead" onClose={()=>setShowAdd(false)}><LeadForm onSave={async v=>{await onCreate(v);setShowAdd(false);}} onCancel={()=>setShowAdd(false)}/></Modal>}{selected&&<LeadDetail key={selected.id} lead={selected} people={people} isAdmin={isAdmin} onClose={closeLead} onUpdate={onUpdate} onCall={onCall}/>}</>;
}
function Modal({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}) {return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal"><div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={18}/></button></div>{children}</div></div>;}
function LeadForm({onSave,onCancel}:{onSave:(v:any)=>Promise<void>;onCancel:()=>void}) {const [v,setV]=useState({patient_name:"",mobile:"",city:"",condition:"Psoriasis",source:"Website",priority:"medium" as "low"|"medium"|"high",notes:""});const [busy,setBusy]=useState(false);const [err,setErr]=useState("");function set(k:string,val:string){setV(o=>({...o,[k]:val}));}async function submit(e:FormEvent){e.preventDefault();if(!v.patient_name.trim()){setErr("Enter the patient name.");return;}if(!/^[6-9]\d{9}$/.test(v.mobile)){setErr("Enter a valid 10-digit Indian mobile number.");return;}setBusy(true);try{await onSave(v);}catch(e:any){setErr(messageFor(e,"Unable to save lead."));}finally{setBusy(false);}}return <form className="form-grid" onSubmit={submit}><label className="span2">Patient name<input required maxLength={120} value={v.patient_name} onChange={e=>set("patient_name",e.target.value)} placeholder="Enter patient name"/></label><label>Mobile number<input required inputMode="numeric" maxLength={10} value={v.mobile} onChange={e=>set("mobile",e.target.value.replace(/\D/g,""))} placeholder="10-digit number"/></label><label>City / location<input maxLength={120} value={v.city} onChange={e=>set("city",e.target.value)} placeholder="e.g. Hyderabad"/></label><label>Condition<select value={v.condition} onChange={e=>set("condition",e.target.value)}>{["Psoriasis","Eczema / Dermatitis","Vitiligo","Acne","Fungal infection","Other","Not sure"].map(x=><option key={x}>{x}</option>)}</select></label><label>Lead source<select value={v.source} onChange={e=>set("source",e.target.value)}>{["Website","Facebook Ads","Instagram Ads","Google Ads","WhatsApp","Referral","Other"].map(x=><option key={x}>{x}</option>)}</select></label><label>Priority<select value={v.priority} onChange={e=>set("priority",e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label><label className="span2">Initial notes<textarea maxLength={4000} value={v.notes} onChange={e=>set("notes",e.target.value)} placeholder="Add enquiry context…"/></label>{err&&<div className="form-error span2">{err}</div>}<div className="form-actions span2"><button type="button" className="secondary-btn" onClick={onCancel}>Cancel</button><button className="primary-btn" disabled={busy}>{busy?"Saving…":"Create lead"}</button></div></form>;}
function LeadDetail({lead,people,isAdmin,onClose,onUpdate,onCall}:{lead:Lead;people:Profile[];isAdmin:boolean;onClose:()=>void;onUpdate:(id:string,p:any)=>Promise<void>;onCall:(v:any)=>Promise<void>}) {
  const [status,setStatus]=useState<LeadStatus>(lead.status);const [owner,setOwner]=useState(lead.assigned_to??"");const [outcome,setOutcome]=useState("No answer");const [notes,setNotes]=useState("");const [follow,setFollow]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");const person=people.find(p=>p.id===lead.assigned_to);
  async function save(){setBusy(true);setError("");try{const changes={
        ...(status!==lead.status?{status}:{}),
        ...(isAdmin && (owner||null)!==lead.assigned_to?{assigned_to:owner||null}:{}),
      };await onUpdate(lead.id,changes);onClose();}catch(e:any){setError(messageFor(e,"Could not save lead changes."));}finally{setBusy(false);}} /* FIXED: telecallers update status without invoking the admin-only assignment RPC. */
  async function call(){setBusy(true);setError("");try{await onCall({lead_id:lead.id,outcome,notes,follow_up_at:follow?new Date(follow).toISOString():null});onClose();}catch(e:any){setError(messageFor(e,"Could not save call record."));}finally{setBusy(false);}}
  return <Modal title={`Lead details · ${lead.lead_code}`} onClose={onClose}><div className="detail-top"><div className="detail-avatar">{lead.patient_name.slice(0,1)}</div><div><h3>{lead.patient_name}</h3><p>{lead.mobile} · {lead.city??"Location not added"}</p></div><Badge status={lead.status}/></div><div className="detail-meta"><div><small>Condition</small><b>{lead.condition??"—"}</b></div><div><small>Source</small><b>{lead.source}</b></div><div><small>Assigned to</small><b>{person?.full_name??"Unassigned"}</b></div><div><small>Created</small><b>{fmt(lead.created_at)}</b></div></div>{error&&<div className="form-error">{error}</div>}<div className="detail-section"><h4>Update lead</h4><div className="form-grid"><label>Status<select value={status} onChange={e=>setStatus(e.target.value as LeadStatus)}>{Object.entries(statusLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>{isAdmin&&<label>Assign to<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">Unassigned</option>{people.filter(p=>p.is_active && p.role==="telecaller").map(p=><option value={p.id} key={p.id}>{p.full_name}</option>)}</select></label>}</div><button className="primary-btn full" disabled={busy} onClick={save}>Save lead changes</button></div><div className="detail-section"><h4>Log a call</h4><div className="form-grid"><label>Call outcome<select value={outcome} onChange={e=>setOutcome(e.target.value)}>{["Patient answered","No answer","Busy","Switched off","Not reachable","Call back requested","Interested","Not interested","Appointment confirmed"].map(x=><option key={x}>{x}</option>)}</select></label><label>Next callback (optional)<input type="datetime-local" value={follow} onChange={e=>setFollow(e.target.value)}/></label><label className="span2">Call notes<textarea maxLength={4000} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="What happened during the call?"/></label></div><button className="secondary-btn full" disabled={busy} onClick={call}><PhoneCall size={16}/> Save call record</button></div><a className="whatsapp-link" href={`https://wa.me/91${lead.mobile.replace(/\D/g,"")}?text=${encodeURIComponent(`Hello, Greetings from Sri Bhaskara Ayurvedic Hospital. We tried reaching you regarding your enquiry but couldn't connect with you. Please let us know a convenient time to call you back.`)}`} target="_blank" rel="noreferrer">Open WhatsApp follow-up ↗</a></Modal>;
}
function AssignmentPage({leads,people,onAssign}:{leads:Lead[];people:Profile[];onAssign:(id:string,owner:string)=>Promise<void>}) {
  const [selected,setSelected]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState("");
  const [message,setMessage]=useState("");
  const [failed,setFailed]=useState(false);
  const pending=leads.filter(l=>!l.assigned_to);
  const assigned=leads.filter(l=>!!l.assigned_to);
  async function save(leadId:string) {
    const owner=selected[leadId] ?? "";
    if (!owner && !leads.find(l=>l.id===leadId)?.assigned_to) return; /* FIXED: allow an assigned lead to be unassigned. */
    setBusy(leadId); setMessage(""); setFailed(false);
    try { await onAssign(leadId,owner); setMessage("Lead assignment saved."); }
    catch (e:any) { setFailed(true); setMessage(messageFor(e,"Could not assign the lead. Check the selected employee and retry.")); }
    finally { setBusy(""); }
  }
  return <><PageHeading eyebrow="TEAM OPERATIONS" title="Lead assignment" subtitle="Assign new enquiries or move an existing lead to another telecaller."/><div className="assignment-grid">{people.filter(p=>p.role==="telecaller").map(p=><div className="assign-card" key={p.id}><div className="person"><div className="avatar">{p.full_name.slice(0,1)}</div><div><b>{p.full_name}</b><small>Telecaller</small></div></div><strong>{leads.filter(l=>l.assigned_to===p.id).length}</strong><small>Assigned leads</small></div>)}</div>{message&&<div className={failed?"error-banner":"success-banner"}>{message}</div>}<section className="panel"><div className="panel-head"><div><h3>Unassigned leads</h3><p>Choose a telecaller and assign each lead.</p></div></div><AssignmentTable leads={pending} people={people} selected={selected} setSelected={setSelected} busy={busy} save={save}/></section><section className="panel"><div className="panel-head"><div><h3>Assigned leads</h3><p>You can reassign a lead when workload changes.</p></div></div><AssignmentTable leads={assigned} people={people} selected={selected} setSelected={setSelected} busy={busy} save={save}/></section></>;
}
function AssignmentTable({leads,people,selected,setSelected,busy,save}:{leads:Lead[];people:Profile[];selected:Record<string,string>;setSelected:React.Dispatch<React.SetStateAction<Record<string,string>>>;busy:string;save:(id:string)=>Promise<void>}) {
  return <div className="table-wrap"><table><thead><tr><th>Patient</th><th>Mobile</th><th>Current owner</th><th>Assign to</th><th>Action</th></tr></thead><tbody>{leads.map(l=><tr key={l.id}><td><b>{l.patient_name}</b><small className="table-sub">{l.lead_code}</small></td><td>{l.mobile}</td><td>{people.find(p=>p.id===l.assigned_to)?.full_name??"Unassigned"}</td><td><select className="inline-select" value={selected[l.id]??l.assigned_to??""} onChange={e=>setSelected(s=>({...s,[l.id]:e.target.value}))}><option value="">Unassigned</option>{people.filter(p=>p.role==="telecaller"&&p.is_active).map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}</select></td><td><button className="small-primary" disabled={busy===l.id||((selected[l.id]??l.assigned_to??"")===(l.assigned_to??""))} onClick={()=>void save(l.id)}>{busy===l.id?"Saving…": "Save assignment"}</button></td></tr>)}</tbody></table>{!leads.length&&<div className="empty-state">No leads in this section.</div>}</div>;
}

/* NEW: Admin user management. Existing account-creation flow is retained. */
type ManagedUser = { id:string; full_name:string; email:string; role:string; is_active:boolean; created_at:string };
function UsersPage({people,demo,currentUserId,onCreated}:{people:Profile[];demo:boolean;currentUserId:string;onCreated:()=>Promise<void>}) {
  const [name,setName]=useState(""); const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [busy,setBusy]=useState(false); const [message,setMessage]=useState(""); const [error,setError]=useState(false);
  const [users,setUsers]=useState<ManagedUser[]>([]); const [usersLoading,setUsersLoading]=useState(false);
  const [selectedUser,setSelectedUser]=useState<ManagedUser|null>(null); const [newPassword,setNewPassword]=useState(""); const [confirmPassword,setConfirmPassword]=useState("");
  const [actionBusy,setActionBusy]=useState(false); const [toast,setToast]=useState<{type:"success"|"error";text:string}|null>(null);
  const passwordStrong = isStrongPassword(newPassword);
  async function invokeAdminAction(body:Record<string,unknown>, endpoint="admin-user-management") {
    if(!supabase) throw new UserNotice("Staff administration is unavailable in preview mode.");
    // Supabase supplies the session bearer token. Never forward raw backend text.
    const {data,error}=await supabase.functions.invoke(endpoint,{body});
    if(error) {
      let payload: unknown;
      try { payload=await error.context?.clone()?.json(); } catch { /* non-JSON gateway error */ }
      throw staffError(payload);
    }
    if(data?.error) throw staffError(data);
    return data;
  }
  async function loadUsers(){
    if(demo||!supabase)return; setUsersLoading(true);
    try{const data=await invokeAdminAction({action:"list_users"});setUsers(Array.isArray(data?.users)?data.users:[]);}
    catch(err:any){setToast({type:"error",text:messageFor(err,"Could not load users.")});}
    finally{setUsersLoading(false);}
  }
  useEffect(()=>{void loadUsers();},[demo]);
  async function create(e:FormEvent) {
    e.preventDefault();
    if (demo || !supabase) {setError(true);setMessage("Account creation is unavailable in preview mode.");return;}
    if (!name.trim() || name.trim().length>120) {setError(true);setMessage("Enter a name of up to 120 characters.");return;}
    if (!isStrongPassword(password)) {setError(true);setMessage(passwordMessage);return;}
    setBusy(true);setMessage("");setError(false);
    try {
      await invokeAdminAction({email:email.trim(),password,full_name:name.trim()},"admin-create-user");
      setMessage("Telecaller account created successfully.");
      setName("");setEmail("");setPassword("");
      await onCreated();await loadUsers();
    } catch(err) {
      setError(true);setMessage(messageFor(err,"Could not create the staff account."));
    } finally {setBusy(false);}
  }
  async function resetPassword(e:FormEvent){e.preventDefault();if(!selectedUser)return;if(!passwordStrong){setToast({type:"error",text:passwordMessage});return;}if(newPassword!==confirmPassword){setToast({type:"error",text:"The passwords do not match."});return;}setActionBusy(true);try{await invokeAdminAction({action:"update_password",user_id:selectedUser.id,password:newPassword});setSelectedUser(null);setNewPassword("");setConfirmPassword("");setToast({type:"success",text:`Password updated for ${selectedUser.full_name}.`});}catch(err:any){setToast({type:"error",text:messageFor(err,"Password update failed.")});}finally{setActionBusy(false);}}
  async function deleteUser(user:ManagedUser){if(user.id===currentUserId){setToast({type:"error",text:"You cannot delete your own admin account."});return;}if(!window.confirm(`Delete ${user.full_name} (${user.email})? This removes their sign-in account. This action cannot be undone.`))return;setActionBusy(true);try{await invokeAdminAction({action:"delete_user",user_id:user.id});setToast({type:"success",text:`${user.full_name} was deleted.`});await loadUsers();await onCreated();}catch(err:any){setToast({type:"error",text:messageFor(err,"Could not delete user.")});}finally{setActionBusy(false);}}
  return <><PageHeading eyebrow="ADMINISTRATION" title="Manage users" subtitle="Create, review and securely manage hospital team accounts."/>
    {!demo && <AdminMfaSetup userId={currentUserId}/>}
    {toast&&<div role="status" aria-live="polite" className={`sb-toast ${toast.type}`}><span>{toast.text}</span><button className="icon-btn" aria-label="Dismiss notification" onClick={()=>setToast(null)}><X size={16}/></button></div>}
    <div className="content-grid"><section className="panel"><div className="panel-head"><div><h3>Create telecaller account</h3><p>Each employee should use their own credentials.</p></div><Users size={18}/></div><form className="stack-form" onSubmit={create}><label>Employee full name<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)} placeholder="Enter employee name"/></label><label>Email address<input required type="email" maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="employee@example.com"/></label><label>Temporary password<input required minLength={12} maxLength={128} autoComplete="new-password" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="12–128 characters"/></label><small>{passwordMessage}</small>{message&&<div className={error?"form-error":"success-banner"}>{message}</div>}<button className="primary-btn" disabled={busy}>{busy?"Creating account…":"Create telecaller account"}</button></form><p className="muted">Account creation uses a protected Supabase Edge Function. The service-role key is never placed in browser code.</p></section>
    <section className="panel"><div className="panel-head"><div><h3>Team accounts</h3><p>{demo?`${people.length} sample profiles`:`${users.length} registered accounts`}</p></div><button className="secondary-btn" onClick={()=>void loadUsers()} disabled={usersLoading||demo}><RefreshCw size={15}/> Refresh</button></div>
    {demo?<div className="empty-state">Connect Supabase and sign in as an admin to manage real user accounts.</div>:usersLoading?<div className="empty-state">Loading user accounts…</div>:<div className="table-wrap"><table className="users-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Created</th><th>Actions</th></tr></thead><tbody>{users.map(user=><tr key={user.id}><td><b>{user.full_name}</b>{user.id===currentUserId&&<small className="table-sub">You</small>}</td><td><span className="user-email"><Mail size={13}/>{user.email||"—"}</span></td><td><span className={`role-pill ${user.role}`}>{user.role}</span></td><td>{user.created_at?new Date(user.created_at).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"}):"—"}</td><td><div className="user-actions"><button className="secondary-btn small-action" onClick={()=>{setSelectedUser(user);setNewPassword("");setConfirmPassword("");}} title="Reset password"><KeyRound size={14}/> Reset</button><button className="danger-btn small-action" disabled={actionBusy||user.id===currentUserId} onClick={()=>void deleteUser(user)} title={user.id===currentUserId?"You cannot delete your own account":"Delete user"}><Trash2 size={14}/> Delete</button></div></td></tr>)}</tbody></table>{!users.length&&<div className="empty-state">No user accounts found.</div>}</div>}</section></div>
    {selectedUser&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedUser(null);}}><section className="modal sb-user-modal" role="dialog" aria-modal="true" aria-labelledby="reset-user-title"><div className="modal-head"><div><h3 id="reset-user-title">Reset password</h3><p className="muted">{selectedUser.full_name} · {selectedUser.email}</p></div><button className="icon-btn" onClick={()=>setSelectedUser(null)} aria-label="Close"><X size={18}/></button></div><form className="stack-form" onSubmit={resetPassword}><label>New password<input autoComplete="new-password" minLength={12} maxLength={128} type="password" required value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Enter a strong password"/></label><label>Confirm new password<input autoComplete="new-password" minLength={12} maxLength={128} type="password" required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Re-enter new password"/></label><div className="password-rules"><b>Password requirements</b><span className={newPassword.length>=12?"met":""}>12–128 characters</span><span className={/[A-Z]/.test(newPassword)?"met":""}>One uppercase letter</span><span className={/[a-z]/.test(newPassword)?"met":""}>One lowercase letter</span><span className={/\d/.test(newPassword)?"met":""}>One number</span><span className={/[^A-Za-z0-9\s]/.test(newPassword)?"met":""}>One special character</span></div><div className="modal-actions"><button type="button" className="secondary-btn" onClick={()=>setSelectedUser(null)}>Cancel</button><button className="primary-btn" disabled={actionBusy||!passwordStrong||newPassword!==confirmPassword}>{actionBusy?"Updating…":"Update password"}</button></div></form></section></div>}
  </>;
}

function CallbacksPage({leads,people}:{leads:Lead[];people:Profile[]}) {const callbacks=leads.filter(l=>l.next_follow_up_at).sort((a,b)=>new Date(a.next_follow_up_at!).getTime()-new Date(b.next_follow_up_at!).getTime());return <><PageHeading eyebrow="FOLLOW-UP CENTRE" title="Callbacks" subtitle="Keep every promised patient follow-up visible and on schedule."/><div className="stats-grid compact-stats"><div className="stat-card"><div className="stat-label">Scheduled callbacks</div><div className="stat-value">{callbacks.length}</div></div><div className="stat-card"><div className="stat-label">Overdue</div><div className="stat-value">{callbacks.filter(l=>new Date(l.next_follow_up_at!)<new Date()).length}</div></div><div className="stat-card"><div className="stat-label">Due today</div><div className="stat-value">{callbacks.filter(l=>istDateKey(l.next_follow_up_at!)===istDateKey() /* FIXED */).length}</div></div></div><section className="panel"><div className="panel-head"><div><h3>Callback schedule</h3><p>Sorted by callback date and time</p></div></div><div className="table-wrap"><table><thead><tr><th>Patient</th><th>Assigned to</th><th>Callback date</th><th>Lead status</th><th>Priority</th></tr></thead><tbody>{callbacks.map(l=><tr key={l.id}><td><b>{l.patient_name}</b><small className="table-sub">{l.mobile}</small></td><td>{people.find(p=>p.id===l.assigned_to)?.full_name??"Unassigned"}</td><td><b>{fmt(l.next_follow_up_at!)}</b><small className="table-sub">{new Date(l.next_follow_up_at!)<new Date()?"Overdue":"Scheduled"}</small></td><td><Badge status={l.status}/></td><td><span className={`priority priority-${l.priority}`}>{l.priority}</span></td></tr>)}</tbody></table>{!callbacks.length&&<div className="empty-state">No callbacks scheduled yet.</div>}</div></section></>;}
function TeamPage({leads,people}:{leads:Lead[];people:Profile[]}) {return <><PageHeading eyebrow="TEAM PERFORMANCE" title="Team performance" subtitle="A workload overview for your telecalling team."/><div className="assignment-grid">{people.map(p=>{const owned=leads.filter(l=>l.assigned_to===p.id);const contacted=owned.filter(l=>!["new","assigned","not_called"].includes(l.status)).length;const appt=owned.filter(l=>l.status==="appointment_confirmed").length;return <div className="performance-card" key={p.id}><div className="person"><div className="avatar">{p.full_name.slice(0,1)}</div><div><b>{p.full_name}</b><small>Telecaller</small></div></div><div className="performance-numbers"><div><b>{owned.length}</b><small>Assigned</small></div><div><b>{contacted}</b><small>Contacted</small></div><div><b>{appt}</b><small>Appointments</small></div></div><div className="bar-track"><div className="bar-fill" style={{width:`${owned.length?contacted/owned.length*100:0}%`}}/></div><small className="muted">{owned.length?Math.round(contacted/owned.length*100):0}% of assigned leads have a recorded contact outcome</small></div>})}</div></>;}
function ReportsPage({leads,people,callLogs,isAdmin}:{leads:Lead[];people:Profile[];callLogs:any[];isAdmin:boolean}) {
  const [day,setDay]=useState(istDateKey()); /* FIXED */
  const dailyCalls=callLogs.filter(c=>istDateKey(c.created_at)===day); /* FIXED */
  const dailyLeadRows=leads.filter(l=>istDateKey(l.created_at)===day); /* FIXED */
  const counts=Object.entries(statusLabels).map(([key,label])=>({key:key as LeadStatus,label,count:leads.filter(l=>l.status===key).length})).filter(x=>x.count);
  function exportDaily(){const byId=new Map(leads.map(l=>[l.id,l]));const rows=[["Call date/time","Lead ID","Patient name","Mobile","City","Condition","Lead source","Assigned telecaller","Call outcome","Call notes","Follow-up date/time","Current lead status"],...dailyCalls.map(c=>{const l=byId.get(c.lead_id);return [c.created_at,l?.lead_code??"",l?.patient_name??"",l?.mobile??"",l?.city??"",l?.condition??"",l?.source??"",people.find(p=>p.id===c.employee_id)?.full_name??"",c.outcome,c.notes??"",c.follow_up_at??"",l?statusLabels[l.status]:""];})];if(dailyCalls.length===0)rows.push(["No call records for selected date",...Array(11).fill("")]);const csvCell=(value:unknown)=>{let text=String(value??"");if(/^[\s]*[=+\-@]/.test(text))text="'"+text;return `"${text.replace(/"/g,'""')}"`;}; /* FIXED: neutralise spreadsheet formula injection from patient-entered values. */ const csv="\uFEFF"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n");const a=document.createElement("a");const downloadUrl=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8;"}));a.href=downloadUrl;a.download=`sri-bhaskara-daily-calls-${day}.csv`;a.click();window.setTimeout(()=>URL.revokeObjectURL(downloadUrl),1000);}
  return <><PageHeading eyebrow="INSIGHTS" title="Daily reports" subtitle="Review calling activity and export the selected day's call records."/><section className="panel report-panel"><div className="panel-head"><div><h3>Daily calling report</h3><p>{dailyCalls.length} calls logged · {dailyLeadRows.length} leads created on selected date</p></div><Download size={18}/></div><div className="form-grid"><label>Report date<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label><div className="report-export-action"><button className="primary-btn" onClick={exportDaily}><Download size={16}/> Download daily Excel-compatible CSV</button></div></div><p className="muted">The downloaded CSV opens in Microsoft Excel and includes call time, patient details, employee, outcome, notes and callback time.</p><div className="table-wrap"><table><thead><tr><th>Time</th><th>Patient</th><th>Telecaller</th><th>Outcome</th><th>Follow-up</th></tr></thead><tbody>{dailyCalls.map(c=>{const l=leads.find(x=>x.id===c.lead_id);return <tr key={c.id}><td>{fmt(c.created_at)}</td><td><b>{l?.patient_name??"Lead unavailable"}</b><small className="table-sub">{l?.mobile??""}</small></td><td>{people.find(p=>p.id===c.employee_id)?.full_name??"—"}</td><td>{c.outcome}</td><td>{c.follow_up_at?fmt(c.follow_up_at):"—"}</td></tr>})}</tbody></table>{!dailyCalls.length&&<div className="empty-state">No calls recorded on this date.</div>}</div></section><section className="panel report-panel"><div className="panel-head"><div><h3>Lead status breakdown</h3><p>Current status across visible leads</p></div></div>{counts.map(x=><div className="report-line" key={x.key}><div><Badge status={x.key}/><b>{x.count}</b></div><div className="bar-track"><div className="bar-fill" style={{width:`${leads.length?x.count/leads.length*100:0}%`}}/></div></div>)}{!counts.length&&<div className="empty-state">No report data available.</div>}</section></>;
}


function YesterdayReportPage({leads,people,callLogs,assignments}:{leads:Lead[];people:Profile[];callLogs:any[];assignments:any[]}) {
  const [day,setDay]=useState(istYesterdayKey()); /* NEW: default previous IST calendar day. */
  const [location,setLocation]=useState("all");
  const [telecaller,setTelecaller]=useState("all");
  const [activeCategory,setActiveCategory]=useState("all");
  const byId=new Map(leads.map(l=>[l.id,l]));
  const dayAssignments=assignments.filter(a=>istDateKey(a.assigned_at)===day && a.assigned_to);
  const uniqueAssignments=Array.from(new Map(dayAssignments.map(a=>[`${a.lead_id}:${a.assigned_to}`,a])).values());
  const rows=uniqueAssignments.map(a=>{
    const lead=byId.get(a.lead_id);
    const calls=callLogs.filter(c=>c.lead_id===a.lead_id && c.employee_id===a.assigned_to && istDateKey(c.created_at)===day).sort((x,y)=>new Date(y.created_at).getTime()-new Date(x.created_at).getTime());
    const outcome=String(calls[0]?.outcome??"").toLowerCase();
    let category="other";
    if (lead?.status==="visited" || lead?.status==="treatment_started") category="booked";
    else if (lead?.status==="appointment_confirmed") category="pending";
    else if (["no answer","busy","not reachable","not answered"].includes(outcome)) category="not_answered";
    else if (outcome.includes("switched off")) category="switched_off";
    else if (outcome.includes("not interested")) category="not_interested";
    else if (outcome.includes("callback") || outcome.includes("call back")) category="callback";
    else if (!calls.length) category="not_called";
    return {id:a.id,lead,telecallerId:a.assigned_to,outcome:calls[0]?.outcome??"Not called",callAt:calls[0]?.created_at??a.assigned_at,category};
  }).filter(r=>r.lead);
  const filtered=rows.filter(r=>(location==="all" || (location==="Vizag" ? /vizag|visakhapatnam/i.test(r.lead?.city??"") : (r.lead?.city??"").toLowerCase().includes(location.toLowerCase()))) && (telecaller==="all" || r.telecallerId===telecaller));
  const categories=[{key:"booked",label:"Booked"},{key:"pending",label:"Pending visit"},{key:"not_answered",label:"Not answered"},{key:"not_interested",label:"Not interested"},{key:"callback",label:"Call back later"},{key:"switched_off",label:"Switched off"},{key:"not_called",label:"Not called"},{key:"other",label:"Other"}];
  const counts=categories.map(c=>({...c,count:filtered.filter(r=>r.category===c.key).length}));
  const shown=activeCategory==="all"?filtered:filtered.filter(r=>r.category===activeCategory);
  function exportReport(){const values=[["Assignment date","Patient","Mobile","Location","Telecaller","Call outcome","Category","Call/assignment time"],...filtered.map(r=>[day,r.lead?.patient_name??"",r.lead?.mobile??"",r.lead?.city??"",people.find(p=>p.id===r.telecallerId)?.full_name??"",r.outcome,categories.find(c=>c.key===r.category)?.label??"Other",r.callAt])];const cell=(v:unknown)=>{let t=String(v??"");if(/^\s*[=+\-@]/.test(t))t="'"+t;return `"${t.replace(/"/g,'""')}"`;};const csv="\uFEFF"+values.map(row=>row.map(cell).join(",")).join("\r\n");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8;"}));const a=document.createElement("a");a.href=url;a.download=`sri-bhaskara-yesterdays-report-${day}.csv`;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
  return <><PageHeading eyebrow="CALLING PERFORMANCE" title="Daily Call Report" subtitle="Review leads assigned on the selected IST date and their latest recorded outcome." action={<button className="primary-btn" onClick={exportReport}><Download size={16}/> Export CSV</button>}/><section className="panel report-panel"><div className="form-grid"><label>Report date<input type="date" value={day} onChange={e=>{setDay(e.target.value);setActiveCategory("all");}}/></label><label>Location<select value={location} onChange={e=>setLocation(e.target.value)}><option value="all">All locations</option><option value="Hyderabad">Hyderabad</option><option value="Vizag">Vizag / Visakhapatnam</option><option value="Vijayawada">Vijayawada</option></select></label><label>Telecaller<select value={telecaller} onChange={e=>setTelecaller(e.target.value)}><option value="all">All telecallers</option>{people.filter(p=>p.role==="telecaller").map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label></div><p className="muted">Counts are based on unique lead assignments made on the selected date. Each assignment appears in exactly one category. The visit category uses the patient’s current lead status because historical visit timestamps are not stored in the existing database.</p></section><div className="stats-grid">{counts.map(c=><button type="button" className={`stat-card report-stat ${activeCategory===c.key?"selected":""}`} key={c.key} onClick={()=>setActiveCategory(activeCategory===c.key?"all":c.key)}><div className="stat-label">{c.label}</div><div className="stat-value">{c.count}</div></button>)}<button type="button" className={`stat-card report-stat ${activeCategory==="all"?"selected":""}`} onClick={()=>setActiveCategory("all")}><div className="stat-label">Total calls assigned</div><div className="stat-value">{filtered.length}</div></button></div><section className="panel report-panel"><div className="panel-head"><div><h3>{activeCategory==="all"?"Assigned leads":categories.find(c=>c.key===activeCategory)?.label}</h3><p>{shown.length} records · category totals: {counts.reduce((sum,c)=>sum+c.count,0)} / {filtered.length}</p></div></div><div className="table-wrap"><table><thead><tr><th>Patient</th><th>Mobile</th><th>Location</th><th>Telecaller</th><th>Outcome</th><th>Category</th></tr></thead><tbody>{shown.map(r=><tr key={r.id}><td><b>{r.lead?.patient_name}</b><small className="table-sub">{r.lead?.lead_code}</small></td><td>{r.lead?.mobile}</td><td>{r.lead?.city??"—"}</td><td>{people.find(p=>p.id===r.telecallerId)?.full_name??"—"}</td><td>{r.outcome}</td><td>{categories.find(c=>c.key===r.category)?.label??"Other"}</td></tr>)}</tbody></table>{!shown.length&&<div className="empty-state">No assignments found for the selected date and filters.</div>}</div></section></>;}
