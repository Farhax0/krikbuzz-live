// One small client for any OpenAI-compatible provider. Every caller must work without it.
const PROVIDERS = [
  { name: 'custom', key: 'LLM_API_KEY', url: process.env.LLM_BASE_URL, model: 'default' }, // any other OpenAI-compatible server
  { name: 'groq', key: 'GROQ_API_KEY', url: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', light: 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low' } },
  { name: 'gemini', key: 'GEMINI_API_KEY', url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-flash-lite-latest' },
  { name: 'openrouter', key: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/api/v1', model: 'openai/gpt-oss-20b' },
  { name: 'vercel-ai-gateway', key: 'AI_GATEWAY_API_KEY', url: 'https://ai-gateway.vercel.sh/v1', model: 'openai/gpt-oss-20b' },
];
let oidcToken = null;
const breakers = {};

/** On Vercel each request carries a project token that the AI Gateway accepts. */
export const rememberOidc = (token) => { if (token) oidcToken = token; };

function provider() {
  const found = PROVIDERS.find((p) => p.url && process.env[p.key]);
  if (found) return { ...found, token: process.env[found.key] };
  return oidcToken ? { ...PROVIDERS.at(-1), token: oidcToken } : null;
}

export const llmStatus = () => ({ provider: provider()?.name ?? null });

/** Ask for a JSON object. Returns null on any failure so callers fall back. */
export async function askJson(system, user, { timeoutMs = 6000, maxTokens = 700, light = false } = {}) {
  const p = provider();
  if (!p) return null;
  const model = (light && p.light) || p.model;
  // Groq counts limits per model, so constant commentary can't starve chat moderation or Ask.
  const breaker = breakers[model] ??= { pausedUntil: 0, failures: 0 };
  if (Date.now() < breaker.pausedUntil) return null;
  try {
    const res = await fetch(`${p.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.token}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: process.env.LLM_MODEL || model, temperature: 0.6, max_tokens: maxTokens, ...p.extra,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
    if (!res.ok) {
      const wait = Number(res.headers.get('retry-after')) || (res.status === 429 ? 20 : 0);
      if (wait) breaker.pausedUntil = Date.now() + Math.min(wait, 600) * 1000;
      throw new Error(`${p.name} answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
    }
    const text = (await res.json()).choices?.[0]?.message?.content ?? '';
    const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    breaker.failures = 0;
    return json;
  } catch (err) {
    breaker.failures += 1;
    // After repeated failures stop trying for a minute, so nothing waits on a dead provider.
    if (breaker.failures >= 3) {
      breaker.pausedUntil = Math.max(breaker.pausedUntil, Date.now() + 60_000);
      breaker.failures = 0;
    }
    console.error('llm:', err.message);
    return null;
  }
}
