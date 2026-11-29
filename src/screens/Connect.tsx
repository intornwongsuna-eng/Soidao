import { useState } from 'react';
import { centralConfig, centralDefaults, disconnectCentral, makeClient, saveCentralConfig } from '../data/store';
import { th } from '../i18n/th';

/**
 * Sign this device in to the central database (Supabase) with the branch's account.
 * Accounts are made by the owner in the Supabase dashboard (see docs/central-db-setup.md).
 */
export default function Connect({ onCancel, signedOut }: { onCancel?: () => void; signedOut?: boolean }) {
  const t = th.central;
  const preset = centralDefaults();
  const saved = centralConfig();
  const [url, setUrl] = useState(saved?.url ?? preset?.url ?? '');
  const [key, setKey] = useState(saved?.key ?? preset?.key ?? '');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const showProject = !preset;
  const ok = url.trim().startsWith('https://') && key.trim().length > 20 && email.includes('@') && pass.length >= 6;

  const go = async () => {
    setBusy(true); setErr('');
    const conf = { url: url.trim().replace(/\/+$/, ''), key: key.trim() };
    try {
      const client = await makeClient(conf);
      const { error } = await client.auth.signInWithPassword({ email: email.trim(), password: pass });
      if (error) throw new Error(/invalid/i.test(error.message) ? t.badLogin : error.message);
      const who = await client.rpc('kvk_whoami');
      if (who.error) {
        await client.auth.signOut();
        throw new Error(/no_profile/.test(who.error.message) ? t.noProfile : /kvk_whoami/.test(who.error.message) ? t.noTables : who.error.message);
      }
      saveCentralConfig(conf);
      location.reload();
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      setErr(/fetch|network/i.test(m) ? t.offline : m);
      setBusy(false);
    }
  };
  const useLocal = async () => { await disconnectCentral(); location.reload(); };

  return (
    <div className="screen setup connect">
      <h1>{t.title}</h1>
      <p className="muted">{signedOut ? t.signedOut : t.intro}</p>
      <div className="form">
        {showProject && (
          <>
            <label className="field"><span className="lbl">{t.url}</span><input className="input" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
            <label className="field"><span className="lbl">{t.key}</span><input className="input" autoCapitalize="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} /></label>
            <p className="muted small">{t.keyHint}</p>
          </>
        )}
        <label className="field"><span className="lbl">{t.email}</span><input className="input" type="email" autoComplete="username" autoCapitalize="off" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span className="lbl">{t.password}</span><input className="input" type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
      </div>
      {err && <div className="alert">{err}</div>}
      <p className="muted small">{t.needNet}</p>
      <div className="bottom">
        <button className="btn btn-red" disabled={!ok || busy} onClick={go}>{busy ? t.connecting : t.connect}</button>
        {signedOut
          ? <button className="btn btn-ghost-dark" onClick={useLocal}>{t.useLocal}</button>
          : onCancel && <button className="btn btn-ghost-dark" onClick={onCancel}>{th.common.cancel}</button>}
      </div>
    </div>
  );
}
