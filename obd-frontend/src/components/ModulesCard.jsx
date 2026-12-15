import React, { useEffect, useState } from 'react';
import { CheckSquare, ChevronDown, ChevronRight, Cpu, Pencil, Plus, RefreshCw, Save, Trash2, Undo2 } from 'lucide-react';
import { apiFetch } from '../api';
import { requestClear } from '../lib/clear';
import ClearDtcDialog from './ClearDtcDialog';
import ClearResultCard from './ClearResultCard';

// Calculateurs du véhicule (ECM, ABS, SRS, BCM, IPC…) lus par le boîtier en UDS sur la
// prise OBD : présence, défauts (19 02), référence (22 F113). Adresses de la marque de la
// voiture, d'après le VIN (obd-backend/module_tables.js), ou corrigées ici pour cette voiture.
// La lecture ne modifie rien ; l'effacement (codes cochés ou tous les codes d'un module,
// UDS 14) est fait par le boîtier, dans la voiture.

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
                Adresse {res?.addr || def.addr}{(res?.rx || def.rx) ? ` → ${res?.rx || def.rx}` : ''}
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

const timeFr = (iso) => (iso ? new Date(iso).toLocaleTimeString('fr-FR') : '');
function agoFr(iso) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} jours`;
}

// Où en est la demande « Lire les calculateurs » : demandée → reçue par le boîtier → lecture reçue
function requestStatus(req, box) {
  const last = box?.lastSeenAt ? `dernier envoi du boîtier il y a ${agoFr(box.lastSeenAt)}` : 'aucun envoi du boîtier depuis le démarrage du serveur';
  if (req && !req.doneAt) {
    const what = `${req.count || ''} adresse${req.count > 1 ? 's' : ''} ${req.table || ''}`.trim();
    const auto = req.auto ? 'Nouvelle voiture (VIN lu) : ' : '';
    if (req.deliveredAt) {
      const secs = Math.max(5, Math.round((req.count || 26) * 0.8));
      return { tone: 'info', text: `${auto}demande reçue par le boîtier à ${timeFr(req.deliveredAt)} : lecture en cours des ${what}, environ ${secs} s.` };
    }
    if (req.expired) {
      return { tone: 'error', text: `Demande abandonnée : le boîtier ne s’est pas connecté au serveur dans les 2 minutes (${last}). Rien n’a été lu dans la voiture.` };
    }
    if (!box?.online) {
      return { tone: 'warn', text: `Demande envoyée à ${timeFr(req.requestedAt)}, en attente : le boîtier n’est pas connecté au serveur (${last}). Elle reste valable 2 minutes.` };
    }
    return { tone: 'info', text: `Demande envoyée à ${timeFr(req.requestedAt)} : le boîtier la prend à son prochain envoi.` };
  }
  if (box && !box.online) {
    if (box.simulator) return { tone: 'warn', text: 'Les données en direct viennent du simulateur, qui ne lit pas les calculateurs. Branchez le boîtier sur la voiture.' };
    return { tone: 'warn', text: `Boîtier non connecté au serveur (${last}) : une lecture demandée maintenant attendra 2 minutes qu’il se connecte.` };
  }
  if (box?.obdReady === false) return { tone: 'warn', text: 'Boîtier connecté, mais la voiture ne répond pas (contact coupé ?) : mettez le contact avant de lire.' };
  return null;
}

const TONE_COLOR = { info: 'var(--cyan)', warn: 'var(--orange)', error: 'var(--red)' };

// Détail d'une lecture : liaison avec la voiture, puis requête, réponse brute et signification par module
function ScanDetail({ scan }) {
  const d = scan.detail || {};
  const mods = scan.modules || [];
  const hasRaw = mods.some((m) => m.raw !== null && m.raw !== undefined);
  const n = (x, digits = 1) => Number(x).toLocaleString('fr-FR', { maximumFractionDigits: digits });
  const count = (pred) => mods.filter(pred).length;
  const silent = count((m) => m.state === 'absent');
  const refused = count((m) => m.state === 'no_dtc');
  const read = count((m) => m.state === 'ok' || m.state === 'fault');
  return (
    <div className="mod-detail">
      <div className="mod-detail-ctx">
        <span>Protocole : <strong>{d.proto || '—'}</strong></span>
        <span>Adaptateur : <strong>{d.elm || '—'}</strong>{d.conn ? ` (${d.conn})` : ''}</span>
        <span>Batterie : <strong>{typeof d.volt === 'number' ? `${n(d.volt)} V` : '—'}</strong></span>
        <span>Calculateurs OBD qui répondent au 0100 : <strong className="mono">{d.ecus ? d.ecus.split(',').join(', ') : '—'}</strong></span>
        <span>Durée : <strong>{Number.isInteger(d.ms) && d.ms > 0 ? `${n(d.ms / 1000)} s` : '—'}</strong></span>
      </div>
      <div className="drive-dim" style={{ marginTop: 6 }}>
        {scan.table?.label ? <>Adresses lues : <strong>{scan.table.label}</strong>{scan.table.custom ? ' (corrigées pour cette voiture)' : ''}. </> : null}
        Pour chaque module, le boîtier envoie <span className="mono">ATSH</span> + adresse de requête,{' '}
        <span className="mono">ATCRA</span> + adresse de réponse (n’écouter que lui), <span className="mono">19 02 FF</span> (défauts,
        tous statuts), puis <span className="mono">22 F1 13</span> (référence) si le module répond.
      </div>
      {mods.length > 0 && (
        <div style={{ fontSize: '0.8rem', marginTop: 6 }}>
          Résultat : <strong>{read}</strong> lu{read > 1 ? 's' : ''}, <strong>{refused}</strong> répond{refused > 1 ? 'ent' : ''} mais
          refuse{refused > 1 ? 'nt' : ''} la lecture, <strong>{silent}</strong> sans réponse.
          {silent > 0 && hasRaw && (
            <span className="drive-dim"> « NO DATA » : l’adaptateur n’a rien reçu à l’adresse de réponse du module, donc pas de
              module à cette adresse sur le CAN des broches 6 et 14.</span>
          )}
        </div>
      )}
      {!hasRaw && mods.length > 0 && (
        <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginTop: 6 }}>
          Ce boîtier n’envoie pas encore les réponses brutes : flashez le nouveau firmware pour les voir ici.
        </div>
      )}
      {mods.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="perf-table mod-detail-table">
            <thead>
              <tr><th>Module</th><th>Requête → réponse</th><th>Résultat</th><th>Réponse brute de l’adaptateur</th><th>Signification</th><th>Durée</th></tr>
            </thead>
            <tbody>
              {mods.map((m) => (
                <tr key={m.id} className={m.state}>
                  <td className="mod-detail-name"><span style={{ marginRight: 4 }}>{m.icon}</span>{m.id}</td>
                  <td className="mono" data-l="Requête → réponse">{m.addr}{m.rx ? ` → ${m.rx}` : ''}</td>
                  <td data-l="Résultat">{badgeFor(m).text}</td>
                  <td className="mono" data-l="Réponse brute">{m.raw === null || m.raw === undefined ? '—' : m.raw || '(vide)'}</td>
                  <td data-l="Signification">{m.why || '—'}</td>
                  <td data-l="Durée" style={{ whiteSpace: 'nowrap' }}>{Number.isInteger(m.ms) ? `${n(m.ms, 0)} ms` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Adresses de la voiture : corriger, ajouter, retirer un module ───
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,9}$/;
const ADDR_RE = /^[0-7][0-9A-Fa-f]{2}$/;

function checkRows(rows) {
  if (!rows.length) return 'Au moins un module.';
  if (rows.length > 40) return '40 modules au plus.';
  const ids = new Set();
  const addrs = new Set();
  for (const [i, r] of rows.entries()) {
    const at = `Ligne ${i + 1}`;
    if (!ID_RE.test(r.id.trim())) return `${at} : nom court de 1 à 10 lettres, chiffres ou tirets.`;
    if (!ADDR_RE.test(r.addr.trim())) return `${at} : adresse de requête sur 3 chiffres hexadécimaux (000 à 7FF).`;
    if (!ADDR_RE.test(r.rx.trim())) return `${at} : adresse de réponse sur 3 chiffres hexadécimaux (000 à 7FF).`;
    if (r.addr.trim().toUpperCase() === r.rx.trim().toUpperCase()) return `${at} : la réponse vient d’une autre adresse que la requête.`;
    const id = r.id.trim().toUpperCase();
    const addr = r.addr.trim().toUpperCase();
    if (ids.has(id)) return `${at} : le nom ${id} est déjà pris.`;
    if (addrs.has(addr)) return `${at} : l’adresse ${addr} est déjà dans la liste.`;
    ids.add(id);
    addrs.add(addr);
  }
  return '';
}

const toRows = (mods) => mods.map((m) => ({ id: m.id, name: m.name === m.id ? '' : m.name || '', addr: m.addr, rx: m.rx || '' }));

function AddressEditor({ table, catalog, brandTables, onSaved, onClose, notify }) {
  const [rows, setRows] = useState(() => toRows(catalog));
  const [busy, setBusy] = useState(false);
  const error = checkRows(rows);
  const set = (i, k) => (e) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));

  async function send(body, okText) {
    setBusy(true);
    try {
      const json = await apiFetch('/api/obd/modules/table', { method: 'POST', body: JSON.stringify(body) });
      onSaved(json);
      notify?.(okText, 'ok');
      onClose();
    } catch (e) {
      notify?.(e.message || 'Adresses non enregistrées', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mod-detail" style={{ marginBottom: 10 }}>
      <div style={{ fontSize: '0.8rem', marginBottom: 6 }}>
        Adresses lues pour cette voiture (CAN 11 bits, hexadécimal). La réponse vient en général de la requête + 8
        (Ford, Toyota, Hyundai), + 6A (VW), + 20 (Renault) ou − 20 / − 100 (PSA).
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="perf-table mod-edit-table">
          <thead><tr><th>Nom court</th><th>Nom</th><th>Requête</th><th>Réponse</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><input className="field-control mono" value={r.id} onChange={set(i, 'id')} maxLength={10} placeholder="ABS" /></td>
                <td><input className="field-control" value={r.name} onChange={set(i, 'name')} maxLength={60} placeholder="(nom connu)" /></td>
                <td><input className="field-control mono" value={r.addr} onChange={set(i, 'addr')} maxLength={3} placeholder="760" /></td>
                <td><input className="field-control mono" value={r.rx} onChange={set(i, 'rx')} maxLength={3} placeholder="768" /></td>
                <td>
                  <button className="link-btn" title="Retirer ce module" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                    <Trash2 size={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
        <button className="topbar-btn" onClick={() => setRows((rs) => [...rs, { id: '', name: '', addr: '', rx: '' }])} disabled={rows.length >= 40}>
          <Plus size={13} /> Ajouter un module
        </button>
        <select className="field-control" style={{ width: 'auto' }} value="" onChange={(e) => {
          const t = brandTables.find((b) => b.brand === e.target.value);
          if (t) setRows(toRows(t.modules));
        }}>
          <option value="">Partir des adresses de…</option>
          {brandTables.map((b) => <option key={b.brand} value={b.brand}>{b.label}</option>)}
        </select>
      </div>
      {error && <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginTop: 6 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button className="action-btn" disabled={busy || Boolean(error)}
          onClick={() => send({ modules: rows.map((r) => ({ ...r, id: r.id.trim().toUpperCase(), addr: r.addr.trim().toUpperCase(), rx: r.rx.trim().toUpperCase() })) },
            'Adresses enregistrées pour cette voiture ✓')}>
          <Save size={14} /> Enregistrer pour cette voiture
        </button>
        {table?.custom && (
          <button className="topbar-btn" disabled={busy} onClick={() => send({ reset: true }, `Adresses ${table.label} remises ✓`)}>
            <Undo2 size={13} /> Revenir aux adresses {table.label}
          </button>
        )}
        <button className="topbar-btn" disabled={busy} onClick={onClose}>Annuler</button>
      </div>
    </div>
  );
}

export default function ModulesCard({ liveData, activeVehicle, onSendCommand, clearState, notify }) {
  const [data, setData] = useState(null);
  const [showDetail, setShowDetail] = useState(false);
  const [editing, setEditing] = useState(false);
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
      else next.set(k, { addr: res.addr, rx: res.rx, code: d.code, ftb: d.ftb, name: def.id, label: d.full });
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
  }, [modSeq, vehicleKey]);

  const req = data?.request || null;
  const waiting = Boolean(req && !req.doneAt && !req.expired);

  // Suivi de la demande (toutes les 3 s tant qu'elle est en cours) et de l'état du boîtier (15 s)
  useEffect(() => {
    const id = setInterval(load, waiting ? 3000 : 15000);
    return () => clearInterval(id);
  }, [waiting]);

  async function requestScan() {
    await onSendCommand?.('SCAN_MODULES');
    load();
  }

  const scan = data?.scan || null;
  const sum = data?.summary || null;
  const table = data?.table || null;
  const status = requestStatus(req, data?.box);
  // Défauts vraiment lus (réponse 59) : sans eux, « Aucun défaut » serait faux
  const readCount = (scan?.modules || []).filter((m) => m.state === 'ok' || m.state === 'fault').length;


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
              <span className={`card-badge ${sum.faulty ? 'error' : readCount ? 'ok' : 'warn'}`}>
                {sum.faulty ? `${sum.faulty} en défaut (${sum.dtcCount} code${sum.dtcCount > 1 ? 's' : ''})` : readCount ? 'Aucun défaut' : 'Défauts non lus'}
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
      </div>

      {status && (
        <div className="mod-status" style={{ borderLeftColor: TONE_COLOR[status.tone], marginBottom: 10 }}>{status.text}</div>
      )}
      {scan?.error && (
        <div style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: 10 }}>⚠ {scan.error}</div>
      )}
      {table && (
        <div className="mod-table-info">
          <div>
            Adresses lues : <strong>{table.label}</strong>
            {table.custom
              ? <span className="card-badge warn" style={{ marginLeft: 8 }}>corrigées pour cette voiture</span>
              : table.verified
                ? <span className="card-badge ok" style={{ marginLeft: 8 }}>manuel d’atelier</span>
                : <span className="card-badge" style={{ marginLeft: 8, border: '1px solid var(--border)', color: 'var(--text3)' }}>à confirmer sur la voiture</span>}
            <span className="drive-dim"> · choisies d’après la marque {activeVehicle?.vin ? 'du VIN lu' : 'du véhicule choisi'}{activeVehicle?.make ? ` (${activeVehicle.make})` : ''}</span>
            {!editing && (
              <button className="link-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={() => setEditing(true)}>
                <Pencil size={12} /> Modifier les adresses
              </button>
            )}
          </div>
          {table.note && <div style={{ color: 'var(--text3)', marginTop: 4 }}>{table.note}</div>}
        </div>
      )}
      {editing && (
        <AddressEditor table={table} catalog={data?.catalog || []} brandTables={data?.brandTables || []}
          onSaved={setData} onClose={() => setEditing(false)} notify={notify} />
      )}
      {scan && (
        <div style={{ marginBottom: 10 }}>
          <button className="link-btn" style={{ marginLeft: 0, display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.8rem' }}
            onClick={() => setShowDetail((v) => !v)} aria-expanded={showDetail}>
            {showDetail ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Détail de la lecture
          </button>
          {showDetail && <ScanDetail scan={scan} />}
        </div>
      )}

      <ClearResultCard clearState={clearState} liveData={liveData} onClearItems={clearItems} />

      <ModulesGrid
        catalog={data?.catalog || []}
        scan={scan}
        selected={selected}
        onToggle={toggle}
        onClearModule={(def, res) => setConfirm([{ addr: res.addr, rx: res.rx, all: true, name: def.id, label: `tous les codes ${def.id}` }])}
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
        voiture, puis relecture du module. « Pas de réponse » : rien reçu à l’adresse de réponse du module (NO DATA). Le
        module est absent sur cette version, à une autre adresse, ou branché sur un autre réseau de la voiture que la
        prise OBD ne relie pas à l’adaptateur. « Détail de la lecture » montre la réponse brute de chaque module. Les
        défauts des calculateurs ne sont pas envoyés à Warsha.
      </div>
    </div>
  );
}
