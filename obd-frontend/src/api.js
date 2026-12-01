const RAW_API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export const API_BASE = RAW_API;

const TOKEN_KEY = 'obd_admin_token';

export function getAdminToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAdminToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // stockage indisponible (navigation privée) : le mot de passe sera redemandé
  }
}

// Fonction fournie par AdminTokenDialog : ouvre la fenêtre et renvoie le mot de passe saisi (ou null)
let tokenRequester = null;
export function registerTokenRequester(fn) {
  tokenRequester = fn;
}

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
  const { _retried, headers, ...rest } = options;
  const token = getAdminToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-admin-token': token } : {}),
      ...(headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));

  // Action protégée : on demande le mot de passe atelier puis on rejoue la requête une fois
  if (res.status === 401 && data.code === 'ADMIN_TOKEN_REQUIRED' && tokenRequester && !_retried) {
    if (token) setAdminToken('');
    const entered = await tokenRequester();
    if (entered) {
      setAdminToken(entered);
      return apiFetch(path, { ...options, _retried: true });
    }
    throw new Error('Action annulée : mot de passe atelier requis');
  }

  if (!res.ok || data.success === false) {
    throw new Error(data.error || `Erreur HTTP ${res.status}`);
  }
  return data;
}
