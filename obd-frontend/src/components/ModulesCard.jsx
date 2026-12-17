import React, { useEffect, useState } from 'react';
import { CheckSquare, Cpu, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';
import { requestClear } from '../lib/clear';
import ClearDtcDialog from './ClearDtcDialog';
import ClearResultCard from './ClearResultCard';

// Calculateurs du véhicule (ECM, ABS, SRS, BCM, IPC…) lus par le boîtier en UDS sur la
// prise OBD : présence, défauts (19 02), référence (22 F113). Table d'adresses Ford
// (obd-backend/ecu_modules.js). La lecture ne modifie rien ; l'effacement (codes cochés ou
// tous les codes d'un module, UDS 14) est fait par le boîtier, dans la voiture.

const selKey = (addr, d) => `${addr}|${d.full}`;

const STATUS_LABEL = { confirmed: 'confirmé', pending: 'en attente', present: 'présent' };

function badgeFor(m) {
  if (!m) return { cls: '', text: 'Non lu' };
  if (m.state === 'fault') return { cls: 'error', text: `${m.dtcs.length} défaut${m.dtcs.length > 1 ? 's' : ''}` };
  if (m.state === 'ok') return { cls: 'ok', text: 'OK · aucun défaut' };
  if (m.state === 'no_dtc') return { cls: 'warn', text: 'Répond · défauts non lisibles' };
  return { cls: '', text: 'Pas de réponse' };
}

// Liste des modules : catalogue + résultat de la dernière lecture.
// compact (rapport imprimé) : seuls les modules qui répondent ont une carte, les autres sur une ligne.
// selected / onToggle / onClearModule : cases à cocher et effacement (page Moniteurs seulement)
export function ModulesGrid({ catalog = [], scan, compact = false, selected = null, onToggle = null, onClearModule = null }) {
  const results = new Map((scan?.modules || []).map((m) => [m.id, m]));
  const rows = catalog.map((c) => ({ def: c, res: results.get(c.id) || null }));
  (scan?.modules || []).forEach((m) => {
    if (!catalog.some((c) => c.id === m.id)) rows.push({ def: { id: m.id, name: m.name, icon: m.icon, addr: m.addr }, res: m });
  });

  const shown = compact ? rows.filter((r) => r.res && r.res.state !== 'absent') : rows;
  const silent = compact ? rows.filter((r) => !r.res || r.res.state === 'absent') : [];

  return (
    <div>
      <div className="mod-grid">
        {shown.map(({ def, res }) => {
          const b = badgeFor(scan ? res : null);
          const state = res?.state || (scan ? 'absent' : 'unread');
          return (
            <div key={def.id} className={`mod-item ${state}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: '0.9rem' }}>
                  <span style={{ marginRight: 6 }}>{def.icon}</span>
                  {def.id}
                </strong>
                <span className={`card-badge ${b.cls}`} style={b.cls ? undefined : { border: '1px solid var(--border)', color: 'var(--text3)' }}>
                  {b.text}
                </span>
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text2)', marginTop: 4 }}>{def.name}</div>
              <div className="mono" style={{ fontSize: '0.7rem', color: 'var(--text3)', marginTop: 4 }}>
                Adresse {res?.addr || def.addr}
                {res?.part ? <> · réf. <span style={{ color: 'var(--cyan)' }}>{res.part}</span></> : null}
              </div>
              {res?.dtcs?.length > 0 && (
                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {res.dtcs.map((d, i) => (
                    <div key={`${d.full}-${i}`} style={{ fontSize: '0.75rem' }}>
                      {onToggle && (
                        <input
                          type="checkbox"
                          className="dtc-check"
                          checked={Boolean(selected?.has(selKey(res.addr, d)))}
                          onChange={() => onToggle(def, res, d)}
                          title="Choisir ce code pour l’effacer dans la voiture"
                        />
                      )}
                      <span className="mono" style={{ color: d.status === 'confirmed' ? 'var(--red)' : 'var(--orange)', fontWeight: 700 }}>
                        {d.full}
                      </span>{' '}
                      <span style={{ color: 'var(--text2)' }}>{d.desc || 'Code constructeur'}</span>{' '}
                      <span style={{ color: 'var(--text3)' }}>({STATUS_LABEL[d.status] || d.status})</span>
                    </div>
                  ))}
                  {onClearModule && (
                    <button
                      className="topbar-btn"
                      style={{ fontSize: '0.72rem', padding: '3px 8px', alignSelf: 'flex-start', marginTop: 4 }}
                      onClick={() => onClearModule(def, res)}
                    >
                      Effacer ses codes
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {silent.length > 0 && (
        <div style={{ fontSize: '0.76rem', color: 'var(--text3)', marginTop: 8 }}>
          {scan ? 'Sans réponse' : 'Non lus'} : {silent.map((r) => r.def.id).join(', ')}
        </div>
      )}
    </div>
  );
}

function isFord(make) {
  return /ford|lincoln/i.test(String(make || ''));
}

export default function ModulesCard({ liveData, activeVehicle, onSendCommand, clearState, notify }) {
  const [data, setData] = useState(null);
  const [requestedAt, setRequestedAt] = useState(0);
  // Codes cochés : clé "adresse|code" → élément à effacer ; confirm = éléments en attente de confirmation
  const [selected, setSelected] = useState(() => new Map());
  const [confirm, setConfirm] = useState(null);
  const modSeq = liveData?.mod_seq ?? null;
  const vehicleKey = `${activeVehicle?.vin || ''}|${activeVehicle?.make || ''}|${activeVehicle?.model || ''}`;
  const clearBusy = Boolean(clearState?.pending && !clearState?.expired);

  function toggle(def, res, d) {
    setSelected((prev) => {
      const next = new Map(prev);
      const k = selKey(res.addr, d);
      if (next.has(k)) next.delete(k);
      else next.set(k, { addr: res.addr, code: d.code, ftb: d.ftb, name: def.id, label: d.full });
      return next;
    });
  }

  async function clearItems(items) {
    try {
      await requestClear(items);
      notify?.('Effacement envoyé au boîtier : résultat dès que la voiture a répondu', 'ok');
      setSelected(new Map());
    } catch (e) {
      notify?.(e.message || 'Effacement non envoyé', 'error');
    }
  }

  async function load() {
    try {
      const json = await apiFetch('/api/obd/modules');
      setData(json);
    } catch {
      setData((d) => d || { catalog: [], scan: null });
    }
  }

  // Nouvelle lecture reçue du boîtier (mod_seq change) : rechargée depuis le backend
  useEffect(() => {
    load();
    setRequestedAt(0);
  }, [modSeq, vehicleKey]);

  async function requestScan() {
    setRequestedAt(Date.now());
    const ok = await onSendCommand?.('SCAN_MODULES');
    if (ok === false) setRequestedAt(0);   // commande refusée (mot de passe, réseau)
  }

  const scan = data?.scan || null;
  const sum = data?.summary || null;
  const make = activeVehicle?.make || liveData?.make || '';
  const waiting = requestedAt > 0 && Date.now() - requestedAt < 120000;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Cpu size={16} style={{ verticalAlign: '-2px' }} />
          Calculateurs du véhicule
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {sum && !scan?.error && (
            <>
              <span className={`card-badge ${sum.answering ? 'ok' : 'warn'}`}>{sum.answering} / {sum.total} répondent</span>
              <span className={`card-badge ${sum.faulty ? 'error' : 'ok'}`}>
                {sum.faulty ? `${sum.faulty} en défaut (${sum.dtcCount} code${sum.dtcCount > 1 ? 's' : ''})` : 'Aucun défaut'}
              </span>
            </>
          )}
          <button
            className="action-btn danger"
            onClick={() => setConfirm([...selected.values()])}
            disabled={selected.size === 0 || clearBusy}
            title="Efface dans la voiture les codes cochés (UDS 14)"
          >
            <CheckSquare size={14} /> Effacer la sélection ({selected.size})
          </button>
          <button className="action-btn" onClick={requestScan} disabled={waiting} title="Lecture seule : rien n'est effacé">
            <RefreshCw size={14} /> {waiting ? 'Lecture demandée…' : 'Lire les calculateurs'}
          </button>
        </div>
      </div>

      <div style={{ fontSize: '0.76rem', color: 'var(--text3)', marginBottom: 12 }}>
        {scan ? (
          <>
            Dernière lecture : {new Date(scan.scannedAt).toLocaleString('fr-FR')}
            {scan.make ? ` · ${[scan.make, scan.model].filter(Boolean).join(' ')}` : ''}
            {scan.vin ? ` · VIN ${scan.vin}` : ''}
          </>
        ) : (
          'Pas encore de lecture. Voiture branchée et contact mis, cliquez sur « Lire les calculateurs » (environ 10 s).'
        )}
        {waiting && ' · Le boîtier lit les calculateurs à son prochain envoi (10 à 20 s).'}
      </div>

      {scan?.error && (
        <div style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 10 }}>⚠ {scan.error}</div>
      )}
      {make && !isFord(make) && (
        <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginBottom: 10 }}>
          Adresses des modules Ford : sur une {make}, les modules peuvent ne pas répondre ou ne pas correspondre aux noms.
        </div>
      )}

      <ClearResultCard clearState={clearState} liveData={liveData} onClearItems={clearItems} />

      <ModulesGrid
        catalog={data?.catalog || []}
        scan={scan}
        selected={selected}
        onToggle={toggle}
        onClearModule={(def, res) => setConfirm([{ addr: res.addr, all: true, name: def.id, label: `tous les codes ${def.id}` }])}
      />

      <ClearDtcDialog
        open={Boolean(confirm)}
        mode="selection"
        count={confirm?.length || 0}
        codes={(confirm || []).map((x) => (x.all ? `${x.label}` : `${x.label} (${x.name})`))}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const items = confirm || [];
          setConfirm(null);
          clearItems(items);
        }}
      />

      <div style={{ fontSize: '0.72rem', color: 'var(--text3)', marginTop: 10 }}>
        Lecture : UDS 19 02 (défauts) et 22 F113 (référence). Effacement : UDS 14, fait par le boîtier dans la
        voiture, puis relecture du module. « Pas de réponse » : module absent sur cette version, ou branché sur un
        autre réseau CAN de la voiture que la prise OBD ne relie pas à l’adaptateur. Les défauts des calculateurs ne
        sont pas envoyés à Warsha.
      </div>
    </div>
  );
}
