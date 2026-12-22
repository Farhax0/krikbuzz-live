import { useRef, useState } from 'react';
import { api } from './api.js';

const IDEAS = ['Who is the top scorer?', 'What is the run rate?', 'Who has the best bowling figures?', 'How many sixes so far?'];
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

export function Ask() {
  const [text, setText] = useState('');
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const recognition = useRef(null);

  async function ask(question, aloud = false) {
    if (!question.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const reply = await api('/matches/demo/ask', { method: 'POST', body: { question } });
      setLog((all) => [{ id: Date.now(), question, ...reply }, ...all].slice(0, 20));
      setText('');
      if (aloud && window.speechSynthesis) {
        const speech = new SpeechSynthesisUtterance(reply.answer);
        speech.lang = 'en-IN';
        speechSynthesis.cancel();
        speechSynthesis.speak(speech);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    if (listening) return recognition.current?.stop();
    const r = new Recognition();
    recognition.current = r;
    r.lang = 'en-IN';
    r.onresult = (e) => { const said = e.results[0][0].transcript; setText(said); ask(said, true); };
    r.onerror = (e) => setError(e.error === 'not-allowed' ? 'Allow the microphone in your browser to ask by voice.' : "Didn't catch that. Try again or type it.");
    r.onend = () => setListening(false);
    setError(null);
    setListening(true);
    r.start();
  }

  return (
    <div className="ask">
      <h2>Ask the match</h2>
      <p className="hint">Answers come from this match's ball-by-ball record.</p>
      <form onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label className="sr" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={text} maxLength={300} autoComplete="off" placeholder="Who is the top scorer?" onChange={(e) => setText(e.target.value)} />
        {Recognition && <button type="button" className="secondary" aria-pressed={listening} onClick={listen}>{listening ? 'Listening' : 'Speak'}</button>}
        <button className="primary" disabled={busy}>{busy ? 'Asking' : 'Ask'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ideas">{IDEAS.map((q) => <button key={q} disabled={busy} onClick={() => ask(q)}>{q}</button>)}</div>
      <ul className="answers" aria-live="polite">
        {log.map((r) => <li key={r.id}><p className="who">{r.question}</p><p>{r.answer}</p>{r.grounded && <small>As of ball {r.asOf.over}</small>}</li>)}
      </ul>
    </div>
  );
}
