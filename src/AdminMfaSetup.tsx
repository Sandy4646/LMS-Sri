import { useState, type FormEvent } from "react";
import { supabase } from "./lib/supabase";

// An administrator can opt in for their own account. The setup key exists
// only while the form is open and is never sent to a third-party QR service.
export function AdminMfaSetup({userId}: {userId: string}) {
  const [setup, setSetup] = useState<{id: string; secret: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");

  async function begin() {
    if (!supabase || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const {data, error} = await supabase.auth.getUser();
      if (error || data.user?.id !== userId) throw new Error();
      if (data.user.factors?.some(f => f.factor_type === "totp" && f.status === "verified")) {
        setDone(true);
        return;
      }
      const result = await supabase.auth.mfa.enroll({factorType:"totp",issuer:"Sri Bhaskara CRM"});
      if (result.error) throw result.error;
      setSetup({id:result.data.id, secret:result.data.totp.secret});
    } catch {
      setMessage("Could not start setup. Check that authenticator sign-in is enabled for this project.");
    } finally { setBusy(false); }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !setup || busy || !/^[0-9]{6}$/.test(code)) return;
    setBusy(true);
    try {
      const {error} = await supabase.auth.mfa.challengeAndVerify({factorId:setup.id,code});
      if (error) throw error;
      setSetup(null);
      setMessage("");
      setDone(true);
    } catch { setMessage("Verification failed. Enter the current six-digit code and retry."); }
    finally { setCode(""); setBusy(false); }
  }

  return <section className="panel sb-mfa">
    <h3>Two-step sign-in for your account</h3>
    {done ? <p role="status">Authenticator sign-in is enabled.</p> : setup ?
      <form className="stack-form" onSubmit={verify}>
        <p>In your authenticator app, add a time-based account using this private key. Do not share it.</p>
        <code>{setup.secret}</code>
        <label>Six-digit code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
          autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)}/></label>
        <div className="form-actions">
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>{setSetup(null);setMessage("");setCode("");}}>Cancel</button>
          <button className="primary-btn" disabled={busy}>Confirm setup</button>
        </div>
      </form> :
      <button type="button" className="secondary-btn" disabled={busy} onClick={begin}>Set up authenticator</button>}
    {message && <p role="alert" className="form-error">{message}</p>}
  </section>;
}
