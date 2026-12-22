import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

export function Chat({ messages, user, needLogin }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const list = useRef(null);
  const nearEnd = useRef(true);
  useEffect(() => {
    if (nearEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  async function send(e) {
    e.preventDefault();
    if (!user) return needLogin('Log in to join the chat.');
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api('/matches/demo/chat', { method: 'POST', body: { text } });
      setText('');
      nearEnd.current = true;
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      <ul ref={list} role="log" aria-label="Fan chat" tabIndex={0}
        onScroll={({ currentTarget: el }) => { nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {messages.length ? messages.map((m) => (
          <li key={m.id} className={m.user.id === user?.id ? 'me' : ''}><b>{m.user.name}</b><p>{m.text}</p></li>
        )) : <li className="empty">No messages yet. Say something about that last ball.</li>}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={send}>
        <label className="sr" htmlFor="chat-text">Message</label>
        <input id="chat-text" value={text} maxLength={300} autoComplete="off" placeholder={user ? 'Message the crowd' : 'Log in to chat'} onChange={(e) => setText(e.target.value)} />
        <button className="primary" disabled={busy}>Send</button>
      </form>
    </div>
  );
}
