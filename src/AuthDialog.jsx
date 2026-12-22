import { useEffect, useRef, useState } from 'react';
import { api, setToken } from './api.js';

export function AuthDialog({ reason, onClose, onUser }) {
  const dialog = useRef(null);
  const [mode, setMode] = useState('signup');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => dialog.current.showModal(), []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token, user } = await api(`/auth/${mode}`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      setToken(token);
      onUser(user);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  const joining = mode === 'signup';
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="auth-title">
      <form onSubmit={submit}>
        <h2 id="auth-title">{joining ? 'Create your account' : 'Log in'}</h2>
        <p className="hint">{reason}</p>
        {joining && <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={joining ? 8 : 1} autoComplete={joining ? 'new-password' : 'current-password'} /></label>
        {joining && <p className="hint">At least 8 characters.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{joining ? 'Create account' : 'Log in'}</button>
        <button type="button" className="text" onClick={() => { setMode(joining ? 'login' : 'signup'); setError(null); }}>
          {joining ? 'I already have an account' : 'Create an account instead'}
        </button>
        <button type="button" className="text" onClick={() => dialog.current.close()}>Cancel</button>
      </form>
    </dialog>
  );
}
