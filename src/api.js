const TOKEN = 'krikbuzz.token';
export const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* private mode: carry on without saving */ }
  },
};
let token = store.get(TOKEN);
export const hasToken = () => Boolean(token);
export function setToken(value) {
  token = value;
  store.set(TOKEN, value);
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) {
      setToken(null);
      window.dispatchEvent(new Event('signed-out'));
    }
    throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { status: res.status });
  }
  return data;
}
