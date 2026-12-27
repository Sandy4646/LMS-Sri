import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { supabase } from "./lib/supabase";
import { getMyProfile } from "./lib/data";
import type { Profile } from "./types";

const IDLE_MS = 15 * 60_000;
type EndSession = (reason?: string) => void;
type GateProps = {
  login: (message: string, onDemo: () => void) => ReactNode;
  workspace: (profile: Profile | null, signOut: () => void) => ReactNode;
};

function Waiting({ text }: { text: string }) {
  return <div className="center-screen" role="status"><div className="loader" /><p>{text}</p></div>;
}

// Only this component outlives an identity change. All private data, forms and
// downloads are children of a keyed account boundary, including on sign-out.
export function SessionGate({ login, workspace }: GateProps) {
  const [preview, setPreview] = useState(!supabase);
  const [id, setId] = useState<string | null | undefined>(undefined);
  const [reason, setReason] = useState("");
  const [ending, setEnding] = useState(false);
  const [retry, setRetry] = useState(false);
  const closing = useRef(false);

  const end = useCallback<EndSession>((message = "") => {
    if (!supabase || closing.current) return;
    closing.current = true;
    setEnding(true);
    setRetry(false);
    setId(null);
    setReason(message);
    // Preserve the original all-device sign-out for an explicit staff action.
    // For timeouts and denied access, remove this browser's session immediately.
    const auth = supabase.auth;
    const exit = async () => {
      if (!message) {
        try {
          const globalResult = await auth.signOut();
          if (!globalResult.error) return globalResult;
        } catch { /* Clear the local session even if the provider is offline. */ }
      }
      return auth.signOut({scope:"local"});
    };
    void exit().then(({error}) => {
      if (error) setRetry(true);
      else setEnding(false);
    }).catch(() => setRetry(true)).finally(() => { closing.current = false; });
  }, []);

  useEffect(() => {
    if (!supabase) return;
    const {data: {subscription}} = supabase.auth.onAuthStateChange((event, session) => {
      if (closing.current) return;
      if (event === "SIGNED_OUT" || !session) {
        setId(null);
      } else {
        setReason("");
        setId(session.user.id);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  if (!supabase) return preview ? workspace(null, () => setPreview(false)) : login("", () => setPreview(true));
  if (ending) return retry ?
    <div className="center-screen"><p>Workspace locked. Please finish signing out.</p>
      <button className="primary-btn" onClick={() => end(reason)}>Retry sign out</button></div> :
    <Waiting text="Signing out…" />;
  if (id === undefined) return <Waiting text="Checking your session…" />;
  if (!id) return login(reason, () => {});
  return <Account key={id} id={id} end={end} workspace={workspace}/>;
}

function Account({ id, end, workspace }: {id: string; end: EndSession; workspace: GateProps["workspace"]}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [factor, setFactor] = useState("");
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const client = supabase!;
    let disposed = false;
    let request = 0;
    // Only a timestamp is shared between tabs. Token renewal isn't user activity.
    const activityKey = "sb-crm-activity:" + id;
    let activeAt = Date.now();
    function expired() {
      try {
        const saved = Number(localStorage.getItem(activityKey));
        if (saved > 0 && saved <= Date.now()) activeAt = saved;
      } catch { /* Private browsing can disable storage. Keep the in-memory limit. */ }
      if (Date.now() - activeAt < IDLE_MS) return false;
      try { localStorage.removeItem(activityKey); } catch { /* optional */ }
      end("You were signed out after 15 minutes of inactivity.");
      return true;
    }
    function activity() {
      if (expired()) return;
      activeAt = Date.now();
      try { localStorage.setItem(activityKey, String(activeAt)); } catch { /* optional */ }
    }

    async function check() {
      if (disposed || expired()) return;
      const current = ++request;
      const stale = () => disposed || current !== request;
      try {
        const row = await getMyProfile(id);
        if (stale()) return;
        if (!row || row.id !== id || !row.is_active || !["admin","telecaller"].includes(row.role)) {
          end("Your staff account is inactive or unavailable. Contact the CRM administrator.");
          return;
        }
        if (row.role === "admin") {
          const {data, error: userError} = await client.auth.getUser();
          if (stale()) return;
          if (userError || data.user?.id !== id) throw new Error();
          const enrolled = data.user.factors?.find(f => f.status === "verified" && f.factor_type === "totp");
          if (enrolled) {
            const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
            if (stale()) return;
            if (assurance.error) throw new Error();
            if (assurance.data.currentLevel !== "aal2") {
              setProfile(null);
              setFactor(enrolled.id);
              setError(false);
              return;
            }
          }
        }
        setError(false);
        setFactor("");
        setProfile(row);
      } catch {
        if (!stale()) { setProfile(null); setFactor(""); setError(true); }
      }
    }
    function onFocus() { if (!document.hidden) void check(); }
    const events = ["pointerdown","keydown","scroll","touchstart"] as const;
    if (!expired()) {
      if (!storedActivity(activityKey)) activity();
      void check();
    }
    const idleCheck = window.setInterval(expired, 5_000);
    const accessCheck = window.setInterval(check, 60_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    events.forEach(event => window.addEventListener(event, activity, {passive:true}));
    return () => {
      disposed = true;
      clearInterval(idleCheck);
      clearInterval(accessCheck);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      events.forEach(event => window.removeEventListener(event, activity));
    };
  }, [id, end, revision]);

  if (error) return <div className="center-screen" role="alert">
    <p>Access could not be verified. Check your connection or contact the CRM administrator.</p>
    <button className="primary-btn" onClick={() => setRevision(v=>v+1)}>Retry</button>
    <button className="secondary-btn" onClick={() => end()}>Sign out</button>
  </div>;
  if (factor) return <VerifyAdmin factor={factor} cancel={() => end()}
    verified={() => { setFactor(""); setRevision(v=>v+1); }}/>;
  if (!profile) return <Waiting text="Verifying staff access…" />;
  return <Fragment key={profile.role}>{workspace(profile, () => end())}</Fragment>;
}

function storedActivity(key:string) {
  try { return Boolean(localStorage.getItem(key)); } catch { return false; }
}

function VerifyAdmin({factor, cancel, verified}: {factor:string; cancel:()=>void; verified:()=>void}) {
  const [code,setCode] = useState("");
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  async function verify(e:FormEvent) {
    e.preventDefault();
    if (busy || !/^\d{6}$/.test(code)) return;
    setBusy(true); setFailed(false);
    try {
      const {error} = await supabase!.auth.mfa.challengeAndVerify({factorId:factor,code});
      if (error) throw error;
      verified();
    } catch { setFailed(true); setCode(""); }
    finally { setBusy(false); }
  }
  return <div className="login-screen"><div className="login-panel">
    <form className="login-form" onSubmit={verify}>
      <h2>Verify administrator sign-in</h2>
      <label>Authenticator code<input required autoFocus autoComplete="one-time-code" inputMode="numeric"
        maxLength={6} pattern="[0-9]{6}" value={code} onChange={e=>setCode(e.target.value)}/></label>
      {failed && <p className="form-error">Verification failed. Check the code and try again.</p>}
      <button disabled={busy} className="primary-btn" type="submit">Verify</button>
      <button className="secondary-btn" type="button" onClick={cancel}>Sign out</button>
    </form>
  </div></div>;
}
