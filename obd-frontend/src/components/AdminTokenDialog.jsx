import React, { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { API_BASE, registerTokenRequester } from '../api';

// Fenêtre "Mot de passe atelier", ouverte automatiquement par apiFetch
// quand le serveur refuse une action protégée (effacer DTC, simulateur, véhicule…).
export default function AdminTokenDialog() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const resolverRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    registerTokenRequester(
      () =>
        new Promise((resolve) => {
          resolverRef.current = resolve;
          setValue('');
          setError('');
          setOpen(true);
        })
    );
    return () => registerTokenRequester(null);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  function close(result) {
    setOpen(false);
    resolverRef.current?.(result);
    resolverRef.current = null;
  }

  async function submit(e) {
    e.preventDefault();
    const token = value.trim();
    if (!token) return;
    setChecking(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/check`, { headers: { 'x-admin-token': token } });
      const data = await res.json();
      if (data.valid) close(token);
      else setError('Mot de passe incorrect');
    } catch {
      setError('Serveur injoignable');
    } finally {
      setChecking(false);
    }
  }

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => close(null)}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        onKeyDown={(e) => e.key === 'Escape' && close(null)}
      >
        <h3 id="admin-title" className="modal-title">
          <Lock size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Mot de passe atelier
        </h3>
        <div className="modal-body">
          <p>Cette action agit sur la voiture ou sur les données de l’atelier. Saisissez le mot de passe défini sur le serveur.</p>
          <input
            ref={inputRef}
            type="password"
            className="field-control"
            style={{ width: '100%', marginTop: 12 }}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="current-password"
            aria-invalid={Boolean(error)}
          />
          {error && <div style={{ color: 'var(--red)', fontSize: '0.8rem', marginTop: 6 }}>{error}</div>}
          <p style={{ color: 'var(--text3)', fontSize: '0.75rem', marginTop: 8 }}>Il sera mémorisé sur cet appareil.</p>
        </div>
        <div className="modal-actions">
          <div style={{ flex: 1 }} />
          <button type="button" className="topbar-btn" onClick={() => close(null)}>
            Annuler
          </button>
          <button type="submit" className="action-btn" disabled={checking || !value.trim()}>
            {checking ? 'Vérification…' : 'Valider'}
          </button>
        </div>
      </form>
    </div>
  );
}
