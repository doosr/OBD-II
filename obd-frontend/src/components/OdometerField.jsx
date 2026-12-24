import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { apiFetch } from '../api';
import { fmtKm, hasNum } from '../lib/pids';

// Kilométrage relevé au compteur, pour les voitures qui ne le donnent pas par OBD (PID 01 A6,
// surtout les voitures de 2019 et après). Gardé par le serveur pour ce VIN, avec la date de
// saisie (POST /api/reports/odometer), et repris dans le rapport PDF. Pages Rapports et Véhicule.

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const MAX_KM = 2000000;

const dateFr = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('fr-FR') : '';
};
// « 123 456 », « 123.456 » → « 123456 »
const cleanKm = (text) => String(text || '').replace(/[\s.\u00a0\u202f]/g, '');

export default function OdometerField({ vin, manual, boxKm = null, boxAt = null, note = '', notify, onSaved }) {
  const saved = manual && hasNum(manual.km) ? String(manual.km) : '';
  const [km, setKm] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setKm(saved); }, [vin, saved, manual?.at]);

  const vinOk = VIN_RE.test(String(vin || '').toUpperCase());
  const clean = cleanKm(km);
  const valid = clean === '' || (/^\d{1,7}$/.test(clean) && Number(clean) <= MAX_KM);
  const changed = clean !== saved;
  // Plus bas qu'un relevé précédent : faute de frappe ou compteur à vérifier (pas bloquant)
  const previous = Math.max(hasNum(boxKm) ? Number(boxKm) : 0, saved && changed ? Number(saved) : 0);
  const lower = valid && clean !== '' && previous > 0 && Number(clean) < previous;

  async function save() {
    if (!vinOk || busy || !changed) return;
    if (!valid) {
      notify?.('Kilométrage : un nombre entier de km, exemple 123456', 'error');
      return;
    }
    setBusy(true);
    try {
      const json = await apiFetch('/api/reports/odometer', {
        method: 'POST',
        body: JSON.stringify({ vin: String(vin).toUpperCase(), km: clean === '' ? '' : Number(clean) })
      });
      notify?.(clean === '' ? 'Kilométrage au compteur effacé' : 'Kilométrage au compteur enregistré ✓ : repris dans le rapport PDF', 'ok');
      onSaved?.(json.data || null);
    } catch (e) {
      notify?.(e.message || 'Kilométrage non enregistré', 'error');
    } finally {
      setBusy(false);
    }
  }

  let hint;
  let hintColor = 'var(--text3)';
  if (!vinOk) hint = 'VIN nécessaire pour garder le kilométrage de cette voiture';
  else if (!valid) { hint = 'Un nombre entier de km, exemple 123456'; hintColor = 'var(--orange)'; }
  else if (lower) { hint = `Plus bas que le dernier relevé (${fmtKm(previous)} km) : vérifiez le compteur`; hintColor = 'var(--orange)'; }
  else if (saved && !changed) {
    // km mesurés par le boîtier depuis la saisie : kilométrage estimé
    const driven = hasNum(manual.driven) ? Number(manual.driven) : 0;
    hint = driven >= 0.5 && hasNum(manual.estKm)
      ? `Relevé le ${dateFr(manual.at)} · +${fmtKm(Math.round(driven))} km roulés depuis : environ ${fmtKm(manual.estKm)} km aujourd’hui · repris dans le rapport PDF`
      : `Relevé le ${dateFr(manual.at)} · le boîtier ajoutera les km roulés (kilométrage estimé) · repris dans le rapport PDF`;
  }
  else if (hasNum(boxKm)) hint = `Lu par le boîtier : ${fmtKm(boxKm)} km${boxAt ? ` le ${dateFr(boxAt)}` : ''} · à saisir seulement si la voiture ne le donne plus`;
  else {
    const ask = 'recopiez le compteur du tableau de bord, il sera repris dans le rapport PDF avec la date de saisie';
    hint = note ? `${note} : ${ask}` : ask.charAt(0).toUpperCase() + ask.slice(1);
  }

  return (
    <div className="odometer-field">
      <label className="field-label">Kilométrage au compteur (km)</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          className="field-control mono"
          style={{ maxWidth: 190, ...(lower || !valid ? { borderColor: 'var(--orange)' } : {}) }}
          inputMode="numeric"
          maxLength={11}
          value={km}
          disabled={!vinOk || busy}
          onChange={(e) => setKm(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
          placeholder="ex. 123 456"
        />
        <button className="action-btn" style={{ padding: '8px 14px' }} disabled={!vinOk || busy || !changed} onClick={save}>
          <Save size={15} /> {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
      <div style={{ fontSize: '0.74rem', marginTop: 4, color: hintColor }}>{hint}</div>
    </div>
  );
}
