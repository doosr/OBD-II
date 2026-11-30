const RAW_API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export const API_BASE = RAW_API;

export function getWsUrl() {
  if (RAW_API) {
    const u = new URL(RAW_API);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `Erreur HTTP ${res.status}`);
  }
  return data;
}
