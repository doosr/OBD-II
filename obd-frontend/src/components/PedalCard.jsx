import React, { useEffect, useMemo, useState } from 'react';
import { Ear, Footprints, Search, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';

// Contacteurs de frein et d'embrayage. Aucun PID OBD standard ne les donne : lecture constructeur
// réglée ici, par voiture, comme celle du levier de boîte (adresse du calculateur, requête,
// octet, masque). Adresse inconnue : recherche par comparaison, pédale relâchée puis enfoncée,
// et le bit qui suit la pédale est le contacteur. Deux façons de chercher : lire une plage
// d'identifiants (services 1A, 21, 22), ou écouter le bus CAN quand le calculateur refuse ces
// lectures (Opel). Rien n'est écrit dans la voiture. Données : /api/obd/pedals (pedals.js).
const PEDAL_LABEL = { brake: 'Frein', clutch: 'Embrayage' };
const STATE_TEXT = {
  none: 'Pas réglé : cherchez l’adresse ci-dessous',
  firmware: 'Boîtier sans cette lecture : firmware à mettre à jour',
  pending: 'Réglage envoyé, en attente du boîtier (firmware à mettre à jour si ça dure)',
  waiting: 'Pas encore lu (contact mis ?)',
  refused: 'Le calculateur refuse cette lecture',
  no_answer: 'Pas de réponse du calculateur',
  impossible: 'Lecture impossible (bus K-Line, adaptateur sans filtre ou autre bus CAN)',
  short: 'Réponse trop courte pour l’octet réglé'
};
// Réglage sur un message du bus (« CAN:0C9:… ») : mêmes états, autres mots
const BUS_STATE_TEXT = {
  ...STATE_TEXT,
  no_answer: 'Message pas entendu sur le bus (contact mis ?)',
  impossible: 'Écoute impossible (adaptateur sans moniteur CAN ou bus autre que CAN 11 bits)',
  short: 'Message trop court pour l’octet réglé'
};
const CAN_STEPS = [
  { tag: 'off', label: '1. Pédale relâchée', hint: 'Pied à plat, pédale au repos.' },
  { tag: 'on', label: '2. Pédale enfoncée', hint: 'Gardez la pédale enfoncée pendant toute l’écoute (environ 1 min).' },
  { tag: 'off2', label: '3. Vérification : relâchée', hint: 'Obligatoire ici : écarte les compteurs et les mesures qui changent toutes seules.' }
];
const PASS_STEPS = [
  { tag: 'off', label: '1. Pédale relâchée', hint: 'Pied à plat, pédale au repos.' },
  { tag: 'on', label: '2. Pédale enfoncée', hint: 'Gardez la pédale enfoncée jusqu’à la fin de la lecture.' },
  { tag: 'off2', label: '3. Vérification : relâchée', hint: 'Facultatif : écarte les valeurs qui bougent toutes seules.' }
];
const TOP = { '22': 0x10000, '1A': 0x100, '21': 0x100 };
const WIDTH = { '22': 4, '1A': 2, '21': 2 };

const hx = (n, w = 2) => Number(n).toString(16).toUpperCase().padStart(w, '0');
const bin = (n) => Number(n).toString(2).padStart(8, '0').replace(/(\d{4})(\d{4})/, '$1 $2');
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
const date = (iso) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};
const cleanHex = (v, max) => String(v || '').toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, max);

// Clé d'une plage, comme le boîtier et le serveur : « 7E0:22:1900:256 », « 241/641:1A:00:256 »
function rangeKey(f) {
  const tx = f.tx.toUpperCase();
  const from = parseInt(f.from || '0', 16);
  const rx = f.rx && /^[0-7][0-9A-F]{2}$/.test(tx) && f.rx.toUpperCase() !== hx(parseInt(tx, 16) + 8, 3) ? f.rx.toUpperCase() : '';
  return `${tx}${rx ? `/${rx}` : ''}:${f.svc}:${hx(from, WIDTH[f.svc] || 2)}:${Number(f.n) || 0}`;
}

function formErrors(f) {
  const errors = [];
  const tx = f.tx.toUpperCase();
  if (!/^[0-7][0-9A-F]{2}$/.test(tx) && !/^18DA[0-9A-F]{2}F1$/.test(tx)) errors.push('Adresse de requête : 3 chiffres hexadécimaux (7E0) ou 18DAxxF1.');
  if (f.rx && !/^[0-7][0-9A-F]{2}$/.test(f.rx.toUpperCase())) errors.push('Adresse de réponse : 3 chiffres hexadécimaux (7E8), ou vide.');
  const from = parseInt(f.from || 'x', 16);
  const n = Number(f.n);
  if (!Number.isInteger(from)) errors.push('Début de plage : hexadécimal.');
  if (!Number.isInteger(n) || n < 1 || n > 256) errors.push('Nombre d’identifiants : 1 à 256.');
  else if (Number.isInteger(from) && from + n > TOP[f.svc]) errors.push(`Plage trop longue pour le service ${f.svc} (dernier identifiant ${hx(TOP[f.svc] - 1, WIDTH[f.svc])}).`);
  return errors;
}

export default function PedalCard({ liveData, notify }) {
  const [view, setViewState] = useState(null);
  // Heure de la dernière réponse du serveur : l’état le plus récent (trame du boîtier ou réponse) est affiché
  const [viewAt, setViewAt] = useState(0);
  const setView = (j) => { setViewState(j); setViewAt(Date.now()); };
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ module: '', tx: '7E0', rx: '7E8', svc: '22', from: '1100', n: '256' });
  const [manual, setManual] = useState({ pedal: 'brake', kind: 'req', tx: '7E0', rx: '', req: '', id: '', byte: '0', mask: '01', on: '01' });
  const [mode, setMode] = useState(null);   // 'can' écouter le bus | 'ids' lire des identifiants
  const [canWindow, setCanWindow] = useState(150);
  const carKey = [liveData?.make, liveData?.model, liveData?.vin].join('|');
  const running = liveData?.ids_run === true;
  const canRunning = liveData?.can_run === true;

  const load = () => apiFetch('/api/obd/pedals').then((j) => setView(j)).catch(() => {});
  // Demande pas encore terminée sur le boîtier (remise, démarrage, firmware qui ne répond pas)
  const pendingReq = (r) => Boolean(r && !r.doneAt && !r.expired && Date.now() - Date.parse(r.requestedAt) < 300000);
  const waiting = pendingReq(view?.scan?.request) || pendingReq(view?.canScan?.request);
  // Relu quand la voiture change, quand une passe avance ou se termine, toutes les 3 s pendant une
  // recherche et toutes les 15 s sinon
  useEffect(() => {
    load();
    const t = setInterval(load, running || canRunning || waiting ? 3000 : 15000);
    return () => clearInterval(t);
  }, [carKey, liveData?.ids_seq, liveData?.can_seq, running, canRunning, waiting]);

  // Opel (GM) : le calculateur moteur refuse les lectures 22 et 21, l'écoute du bus est proposée d'abord
  const shownMode = mode || (view?.suggestions?.brand === 'gm' ? 'can' : 'ids');

  // Calculateur proposé : le moteur de la voiture (liste de sa marque)
  const modules = view?.suggestions?.modules || [];
  useEffect(() => {
    if (!form.module && modules.length) {
      const m = modules.find((x) => x.id === 'ECM') || modules[0];
      setForm((f) => ({ ...f, module: m.id, tx: m.addr, rx: m.rx || '' }));
    }
  }, [modules.length]);

  const key = rangeKey(form);
  const errors = formErrors(form);
  const range = useMemo(() => (view?.ranges || []).find((r) => r.key === key) || null, [view, key]);
  const scan = view?.scan || {};
  const req = scan.request;
  const box = scan.box;
  // Trame du boîtier reçue après la dernière réponse du serveur : elle fait foi (appuyé / relâché en direct) ;
  // sinon la réponse (compteur remis à zéro, réglage enregistré) jusqu’à la trame suivante
  const live = (liveData?.pedals && (liveData._rx || 0) >= viewAt ? liveData.pedals : view?.live) || liveData?.pedals || {};

  async function post(url, body, okText, method = 'POST') {
    setBusy(true);
    try {
      const j = await apiFetch(url, { method, body: JSON.stringify(body) });
      setView(j);
      if (okText) notify?.(okText, 'ok');
      return j;
    } catch (e) {
      notify?.(e.message || 'Erreur', 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }

  const startPass = (tag) => {
    if (errors.length) { notify?.(errors[0], 'error'); return; }
    post('/api/obd/pedals/scan', { tx: form.tx, rx: form.rx, svc: form.svc, from: form.from, n: Number(form.n), tag },
      'Passe demandée au boîtier : elle démarre à son prochain envoi');
  };
  const usePedal = (pedal, id, b) => post('/api/obd/pedals', {
    pedal,
    signal: { tx: form.tx, rx: form.rx, req: `${form.svc}${id}`, byte: b.i, mask: b.mask, on: b.value }
  }, `${PEDAL_LABEL[pedal]} : lecture enregistrée pour cette voiture, envoyée au boîtier ✓`);
  const saveManual = () => {
    const bits = { byte: Number(manual.byte), mask: parseInt(manual.mask || '0', 16), on: parseInt(manual.on || '0', 16) };
    post('/api/obd/pedals', {
      pedal: manual.pedal,
      signal: manual.kind === 'can' ? { bus: 'can', id: manual.id, ...bits } : { tx: manual.tx, rx: manual.rx, req: manual.req, ...bits }
    }, `${PEDAL_LABEL[manual.pedal]} : lecture enregistrée ✓`);
  };

  // ─── Écoute du bus CAN ───
  const can = view?.can || null;
  const canReq = view?.canScan?.request || null;
  const canBox = view?.canScan?.box || null;
  const startCanPass = (tag) => post('/api/obd/pedals/can', { tag, w: canWindow },
    'Écoute demandée au boîtier : elle démarre à son prochain envoi');
  const useCanPedal = (pedal, id, b) => post('/api/obd/pedals', {
    pedal,
    signal: { bus: 'can', id, byte: b.i, mask: b.mask, on: b.value }
  }, `${PEDAL_LABEL[pedal]} : message ${id} enregistré, envoyé au boîtier ✓ Appuyez sur la pédale pour contrôler.`);
  let canProgress = null;
  if (canBox?.running) {
    canProgress = `Écoute en cours (${PASS_LABEL(canBox.tag)}) : ${canBox.done ?? 0}/${canBox.n ?? '?'} écoutes, ${canBox.ids ?? 0} message(s) différent(s) entendus`;
  } else if (canReq && !canReq.doneAt) {
    if (canReq.expired) canProgress = 'Le boîtier n’a pas pris la demande (hors ligne ?) : relancez l’écoute';
    else if (canReq.deliveredAt && Date.now() - Date.parse(canReq.deliveredAt) > 20000) {
      canProgress = 'Le boîtier a reçu la demande mais ne répond pas : son firmware n’a pas encore l’écoute du bus (à flasher)';
    } else canProgress = canReq.deliveredAt ? 'Demande remise au boîtier, démarrage…' : 'En attente du boîtier (prochain envoi, quelques secondes)';
  } else if (canReq?.doneAt && canReq.error) {
    canProgress = `Écoute arrêtée : ${canReq.error}`;
  }
  const canOffDone = Boolean(can?.passes?.off && !can.passes.off.err);
  const canOnDone = Boolean(can?.passes?.on && !can.passes.on.err);
  const canChecked = Boolean(can?.passes?.off2 && !can.passes.off2.err);
  const canBusy = busy || canRunning || running || Boolean(canReq && !canReq.doneAt && !canReq.expired);
  const removePedal = (pedal) => post('/api/obd/pedals', { pedal, signal: null }, `${PEDAL_LABEL[pedal]} : plus de lecture`);
  const resetCount = (pedal) => post('/api/obd/pedals/counts', { pedal }, `${PEDAL_LABEL[pedal]} : compteur remis à zéro`, 'DELETE');
  const pickRange = (r) => setForm((f) => ({ ...f, module: modules.find((m) => m.addr === r.tx)?.id || '', tx: r.tx, rx: r.rx || '', svc: r.svc, from: r.from, n: String(r.n) }));

  // Où en est la passe demandée
  let progress = null;
  if (box?.running) {
    progress = `Lecture en cours (${PASS_LABEL(box.tag)}) : ${box.done ?? 0}/${box.n ?? '?'} identifiants, ${box.ok ?? 0} réponse(s)`;
  } else if (req && !req.doneAt) {
    if (req.expired) progress = 'Le boîtier n’a pas pris la demande (hors ligne ?) : relancez la passe';
    else progress = req.deliveredAt ? 'Demande remise au boîtier, démarrage…' : 'En attente du boîtier (prochain envoi, quelques secondes)';
  } else if (req?.doneAt && req.error) {
    progress = `Passe arrêtée : ${req.error}`;
  }

  const offDone = Boolean(range?.passes?.off && !range.passes.off.err);
  const onDone = Boolean(range?.passes?.on && !range.passes.on.err);
  const passBusy = busy || running || canRunning || Boolean(req && !req.doneAt && !req.expired);

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><Footprints size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Contacteurs de frein et d’embrayage</div>
        {view?.box && !view.box.firmware && view.box.online ? <span className="card-badge warn">Firmware à mettre à jour</span> : null}
      </div>
      <div className="drive-dim" style={{ marginBottom: 10 }}>
        Aucun PID OBD standard ne donne les pédales : le boîtier lit un identifiant constructeur du calculateur, réglé ici pour
        cette voiture. Lecture seule, rien n’est écrit dans la voiture. Contact mis, moteur arrêté de préférence pour chercher.
        Une fois réglé, le boîtier relit les pédales plusieurs fois par seconde, compte chaque appui et prévient le site dès qu’une
        pédale change d’état.
      </div>

      {/* ─── Maintenant ─── */}
      <div className="perf-live">
        {['brake', 'clutch'].map((p) => {
          const s = live?.[p] || { state: 'none' };
          const read = s.state === 'read';
          return (
            <div key={p} className={`perf-live-tile pedal-tile${read && s.pressed ? ' on' : ''}`}>
              <div className="perf-live-label">{PEDAL_LABEL[p]}</div>
              <div className="perf-live-value">{read ? (s.pressed ? 'Appuyé' : 'Relâché') : '—'}</div>
              <div className="perf-live-sub">
                {read
                  ? <span className="mono">{s.sig} · octet {s.byte} = {hx(s.value)} ({bin(s.value)}) · masque {hx(s.mask)}</span>
                  : (String(s.sig || '').startsWith('CAN:') ? BUS_STATE_TEXT : STATE_TEXT)[s.state] || s.state}
              </div>
              {view?.signals?.[p] && s.count ? (
                <div className="pedal-count">
                  <div><b className="mono">{s.count.trip}</b><span>appui{s.count.trip > 1 ? 's' : ''} depuis le contact</span></div>
                  <div><b className="mono">{s.count.total}</b><span>au total{s.count.since ? ` depuis le ${date(s.count.since)}` : ''}</span></div>
                </div>
              ) : null}
              {view?.signals?.[p] ? (
                <div>
                  <button className="link-btn" style={{ marginLeft: 0 }} disabled={busy} onClick={() => removePedal(p)}>Supprimer ce réglage</button>
                  {s.count?.total ? <button className="link-btn" disabled={busy} onClick={() => resetCount(p)}>Compteur à zéro</button> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* ─── Comment chercher ─── */}
      <div className="drive-rows" style={{ marginTop: 6 }}>
        <span className="drive-dim">Trouver le contacteur :</span>
        <button className={`drive-row pedal-chip${shownMode === 'can' ? ' cur' : ''}`} onClick={() => setMode('can')}>
          <Ear size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />Écouter le bus CAN
        </button>
        <button className={`drive-row pedal-chip${shownMode === 'ids' ? ' cur' : ''}`} onClick={() => setMode('ids')}>
          <Search size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />Lire des identifiants (1A, 21, 22)
        </button>
      </div>

      {shownMode === 'can' ? (
        <>
          <div className="drive-specs-title" style={{ marginTop: 6 }}><Ear size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />Écouter le bus CAN : comparer trois écoutes</div>
          <div className="drive-dim" style={{ marginBottom: 8 }}>
            Les calculateurs s’envoient en permanence des messages (moteur, ABS / ESP, tableau de bord) ; l’état des pédales en fait
            normalement partie. Le boîtier les écoute sur la prise OBD sans rien envoyer, pédale relâchée, enfoncée, puis relâchée :
            le bit qui suit la pédale est le contacteur. Les bits qui bougent tout seuls (compteurs, sommes de contrôle) sont écartés.
            Contact mis, moteur arrêté, une pédale à la fois. Pour les calculateurs qui refusent les lectures 22 et 21 (Opel).
          </div>
          <div className="pedal-form" style={{ gridTemplateColumns: 'minmax(220px, 360px)' }}>
            <div>
              <label className="field-label">Durée d’écoute</label>
              <select className="field-control" value={canWindow} onChange={(e) => setCanWindow(Number(e.target.value))}>
                {Object.entries(can?.windows || { 150: 'Normale (environ 1 min)' }).map(([w, label]) => <option key={w} value={w}>{label}</option>)}
              </select>
            </div>
          </div>
          <div className="pedal-steps">
            {CAN_STEPS.map((s) => {
              const pass = can?.passes?.[s.tag];
              const disabled = canBusy || (s.tag === 'on' && !canOffDone) || (s.tag === 'off2' && !canOnDone);
              return (
                <div key={s.tag} className={`pedal-step${pass && !pass.err ? ' done' : ''}`}>
                  <button className="action-btn" disabled={disabled} onClick={() => startCanPass(s.tag)}>{s.label}</button>
                  <div className="drive-dim">{s.hint}</div>
                  {pass ? (
                    <div className="perf-live-sub">
                      {pass.err
                        ? <span className="tire-error">{pass.err}</span>
                        : <>{time(pass.at)} · {pass.ids} message(s) différent(s) entendus{pass.full ? ` · ${pass.full} écoute(s) débordée(s), réécoutées une par une` : ''}{pass.engine ? ' · moteur tournant' : ''}{pass.more ? ' · tronqué' : ''}</>}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          {canProgress ? <div className="perf-live-sub" style={{ margin: '6px 0' }}>{canProgress}</div> : null}

          {canOffDone && canOnDone ? (
            can.diff.length ? (
              <>
                <table className="perf-table">
                  <thead>
                    <tr>
                      <th>Message</th><th>Octet</th><th>Relâchée</th><th>Enfoncée</th><th>Vérif.</th><th>Bits</th><th>Utiliser pour</th>
                    </tr>
                  </thead>
                  <tbody>
                    {can.diff.flatMap((r) => (r.kind !== 'changed'
                      ? [<tr key={r.id}><td className="mono">{r.id}</td><td colSpan={6} className="drive-dim">{r.kind === 'only_on' ? 'entendu seulement pédale enfoncée' : 'entendu seulement pédale relâchée'} (message lent ou envoyé à l’occasion : écoute plus longue)</td></tr>]
                      : r.bytes.map((b, k) => {
                        const ok = b.check === 'confirmed';
                        return (
                          <tr key={`${r.id}-${b.i}`} className={ok && b.bits === 1 ? 'opt' : ''}>
                            <td className="mono">{k === 0 ? r.id : ''}</td>
                            <td className="mono">{b.i}</td>
                            <td className="mono">{hx(b.off)} <span className="drive-dim">{bin(b.off)}</span></td>
                            <td className="mono">{hx(b.on)} <span className="drive-dim">{bin(b.on)}</span></td>
                            <td>{b.check === 'confirmed' ? '✓ revenu' : b.check === 'noise' ? '✗ bouge seul' : 'passe 3 à faire'}</td>
                            <td className="mono">{b.bits === 1 ? `bit ${Math.log2(b.mask)}` : `${b.bits} bits`}</td>
                            <td>
                              <button className="link-btn" style={{ marginLeft: 0 }} disabled={busy || !ok} title={ok ? '' : 'Seulement après la vérification (passe 3), si l’octet est revenu'} onClick={() => useCanPedal('brake', r.id, b)}>Frein</button>
                              <button className="link-btn" disabled={busy || !ok} title={ok ? '' : 'Seulement après la vérification (passe 3), si l’octet est revenu'} onClick={() => useCanPedal('clutch', r.id, b)}>Embrayage</button>
                            </td>
                          </tr>
                        );
                      })))}
                  </tbody>
                </table>
                <div className="drive-dim" style={{ marginTop: 6 }}>
                  {canChecked
                    ? 'En vert : un seul bit change et il est revenu à la vérification, le plus probable pour un contacteur. « Utiliser » n’est possible que sur une ligne revenue. Ensuite, appuyez sur la pédale : l’état en haut doit suivre aussitôt (dans les 2 s) et rester « Appuyé » tant que vous la tenez.'
                    : 'Faites la vérification (passe 3, pédale relâchée) : sans elle, un compteur qui avance ressemble à un contacteur.'}
                </div>
              </>
            ) : (
              <div className="tire-error">
                Aucun bit ne suit la pédale dans ces écoutes. Recommencez en gardant la pédale bien enfoncée pendant toute la passe 2,
                ou choisissez une écoute plus longue (messages lents).
              </div>
            )
          ) : null}
          {can?.passes?.off ? (
            <button className="link-btn" style={{ marginLeft: 0, marginTop: 6 }} disabled={busy} onClick={() => post('/api/obd/pedals/can', {}, null, 'DELETE')}>
              <Trash2 size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />Effacer ces écoutes
            </button>
          ) : null}
        </>
      ) : null}

      {shownMode === 'ids' ? (<>
      {/* ─── Recherche par comparaison ─── */}
      <div className="drive-specs-title" style={{ marginTop: 6 }}><Search size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />Trouver l’adresse : comparer deux lectures</div>
      <div className="drive-dim" style={{ marginBottom: 8 }}>
        Le boîtier lit une plage d’identifiants (au plus 256), une fois pédale relâchée, une fois pédale enfoncée. L’octet
        qui change avec la pédale est le contacteur. Environ 15 à 30 s par passe moteur arrêté, plus longtemps moteur tournant.
        {view?.suggestions?.brand === 'gm' ? ' Opel (GM) : contacteurs câblés sur le calculateur moteur 7E0 ; adresse non publiée, essayez les plages proposées l’une après l’autre.' : ''}
      </div>
      <div className="pedal-form">
        <div>
          <label className="field-label">Calculateur</label>
          <select className="field-control" value={form.module} onChange={(e) => {
            const m = modules.find((x) => x.id === e.target.value);
            setForm((f) => ({ ...f, module: e.target.value, ...(m ? { tx: m.addr, rx: m.rx || '' } : {}) }));
          }}>
            {modules.map((m) => <option key={m.id} value={m.id}>{m.id} — {m.name} ({m.addr})</option>)}
            <option value="">Autre adresse</option>
          </select>
        </div>
        <div>
          <label className="field-label">Requête / réponse</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="field-control mono" value={form.tx} maxLength={8} onChange={(e) => setForm({ ...form, module: '', tx: cleanHex(e.target.value, 8) })} placeholder="7E0" />
            <input className="field-control mono" value={form.rx} maxLength={3} onChange={(e) => setForm({ ...form, module: '', rx: cleanHex(e.target.value, 3) })} placeholder="7E8" />
          </div>
        </div>
        <div>
          <label className="field-label">Service</label>
          <select className="field-control" value={form.svc} onChange={(e) => setForm({ ...form, svc: e.target.value, from: e.target.value === '22' ? form.from.padStart(4, '0') : form.from.slice(-2) })}>
            {['22', '1A', '21'].map((k) => <option key={k} value={k}>{view?.services?.[k]?.label || k}</option>)}
          </select>
        </div>
        <div>
          <label className="field-label">Début (hexa)</label>
          <input className="field-control mono" value={form.from} maxLength={WIDTH[form.svc]} onChange={(e) => setForm({ ...form, from: cleanHex(e.target.value, WIDTH[form.svc]) })} />
        </div>
        <div>
          <label className="field-label">Nombre</label>
          <input className="field-control mono" inputMode="numeric" value={form.n} maxLength={3} onChange={(e) => setForm({ ...form, n: e.target.value.replace(/\D/g, '') })} />
        </div>
      </div>
      {(view?.suggestions?.ranges || []).length ? (
        <div className="drive-rows">
          <span className="drive-dim">Plages proposées :</span>
          {view.suggestions.ranges.map((r) => {
            const end = hx(parseInt(r.from, 16) + r.n - 1, WIDTH[r.svc]);
            const active = form.svc === r.svc && form.from === r.from && Number(form.n) === r.n;
            return (
              <button key={`${r.svc}${r.from}`} className={`drive-row pedal-chip${active ? ' cur' : ''}`} onClick={() => setForm({ ...form, svc: r.svc, from: r.from, n: String(r.n) })}>
                {r.svc} {r.from}–{end}
              </button>
            );
          })}
        </div>
      ) : null}
      {errors.map((e) => <div key={e} className="tire-error">{e}</div>)}

      <div className="pedal-steps">
        {PASS_STEPS.map((s) => {
          const pass = range?.passes?.[s.tag];
          const disabled = passBusy || errors.length > 0 || (s.tag === 'on' && !offDone) || (s.tag === 'off2' && !onDone);
          return (
            <div key={s.tag} className={`pedal-step${pass && !pass.err ? ' done' : ''}`}>
              <button className="action-btn" disabled={disabled} onClick={() => startPass(s.tag)}>{s.label}</button>
              <div className="drive-dim">{s.hint}</div>
              {pass ? (
                <div className="perf-live-sub">
                  {pass.err
                    ? <span className="tire-error">{pass.err}</span>
                    : <>{time(pass.at)} · {pass.answered} réponse(s), {pass.refused} refus, {pass.none} sans réponse{pass.engine ? ' · moteur tournant' : ''}{pass.more ? ' · tronqué : réduisez la plage' : ''}</>}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {progress ? <div className="perf-live-sub" style={{ margin: '6px 0' }}>{progress}</div> : null}

      {/* ─── Résultat de la comparaison ─── */}
      {range?.passes?.off && range?.passes?.on ? (
        range.diff.length ? (
          <table className="perf-table">
            <thead>
              <tr>
                <th>Identifiant</th><th>Octet</th><th>Relâchée</th><th>Enfoncée</th>{range.passes.off2 ? <th>Vérif.</th> : null}<th>Bits</th><th>Utiliser pour</th>
              </tr>
            </thead>
            <tbody>
              {range.diff.flatMap((r) => (r.kind !== 'changed'
                ? [<tr key={r.id}><td className="mono">{form.svc} {r.id}</td><td colSpan={range.passes.off2 ? 6 : 5} className="drive-dim">{r.kind === 'only_on' ? 'répond seulement pédale enfoncée' : 'répond seulement pédale relâchée'}</td></tr>]
                : r.bytes.map((b, k) => (
                  <tr key={`${r.id}-${b.i}`} className={b.check === 'confirmed' || (!b.check && b.bits === 1) ? 'opt' : ''}>
                    <td className="mono">{k === 0 ? `${form.svc} ${r.id}` : ''}</td>
                    <td className="mono">{b.i}</td>
                    <td className="mono">{hx(b.off)} <span className="drive-dim">{bin(b.off)}</span></td>
                    <td className="mono">{hx(b.on)} <span className="drive-dim">{bin(b.on)}</span></td>
                    {range.passes.off2 ? <td>{b.check === 'confirmed' ? '✓ revenu' : b.check === 'noise' ? '✗ bouge seul' : '—'}</td> : null}
                    <td className="mono">{b.bits === 1 ? `bit ${Math.log2(b.mask)}` : `${b.bits} bits`}</td>
                    <td>
                      <button className="link-btn" style={{ marginLeft: 0 }} disabled={busy} onClick={() => usePedal('brake', r.id, b)}>Frein</button>
                      <button className="link-btn" disabled={busy} onClick={() => usePedal('clutch', r.id, b)}>Embrayage</button>
                    </td>
                  </tr>
                ))))}
            </tbody>
          </table>
        ) : (
          <div className="tire-error">Aucun octet ne change dans cette plage : la pédale n’y est pas. Essayez une autre plage ou un autre service.</div>
        )
      ) : null}
      {range?.diff?.length ? (
        <div className="drive-dim" style={{ marginTop: 6 }}>
          En vert : un seul bit change (ou confirmé par la vérification), le plus probable pour un contacteur. Après « Utiliser »,
          l’état Appuyé / Relâché s’affiche en haut : appuyez sur la pédale pour contrôler.
        </div>
      ) : null}

      {/* ─── Plages déjà lues ─── */}
      {(view?.ranges || []).length ? (
        <div className="drive-specs">
          <div className="drive-specs-title">Plages déjà lues sur cette voiture</div>
          {view.ranges.map((r) => (
            <div key={r.key} className="mono" style={{ fontSize: '0.76rem' }}>
              <button className="link-btn" style={{ marginLeft: 0 }} onClick={() => pickRange(r)}>{r.key}</button>
              <span className="drive-dim"> · {['off', 'on', 'off2'].filter((t) => r.passes[t]).length} passe(s) · {r.diff.filter((d) => d.kind === 'changed').length} identifiant(s) qui changent</span>
              <button className="link-btn" disabled={busy} onClick={() => post('/api/obd/pedals/scan', { key: r.key }, null, 'DELETE')}><Trash2 size={11} /></button>
            </div>
          ))}
        </div>
      ) : null}
      </>) : null}

      {/* ─── Réglage manuel ─── */}
      <details className="drive-specs">
        <summary className="drive-specs-title" style={{ cursor: 'pointer' }}>Réglage manuel (adresse connue)</summary>
        <div className="pedal-form pedal-form-manual">
          <div>
            <label className="field-label">Pédale</label>
            <select className="field-control" value={manual.pedal} onChange={(e) => setManual({ ...manual, pedal: e.target.value })}>
              <option value="brake">Frein</option>
              <option value="clutch">Embrayage</option>
            </select>
          </div>
          <div>
            <label className="field-label">Type</label>
            <select className="field-control" value={manual.kind} onChange={(e) => setManual({ ...manual, kind: e.target.value })}>
              <option value="req">Requête au calculateur</option>
              <option value="can">Message du bus CAN</option>
            </select>
          </div>
          {manual.kind === 'can' ? (
            <div>
              <label className="field-label">Message (identifiant)</label>
              <input className="field-control mono" value={manual.id} maxLength={3} onChange={(e) => setManual({ ...manual, id: cleanHex(e.target.value, 3) })} placeholder="0C9" />
            </div>
          ) : (
            <>
              <div>
                <label className="field-label">Requête / réponse</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="field-control mono" value={manual.tx} maxLength={8} onChange={(e) => setManual({ ...manual, tx: cleanHex(e.target.value, 8) })} placeholder="7E0" />
                  <input className="field-control mono" value={manual.rx} maxLength={3} onChange={(e) => setManual({ ...manual, rx: cleanHex(e.target.value, 3) })} placeholder="auto" />
                </div>
              </div>
              <div>
                <label className="field-label">Requête (1A, 21, 22…)</label>
                <input className="field-control mono" value={manual.req} maxLength={16} onChange={(e) => setManual({ ...manual, req: cleanHex(e.target.value, 16) })} placeholder="221940" />
              </div>
            </>
          )}
          <div>
            <label className="field-label">Octet</label>
            <input className="field-control mono" inputMode="numeric" value={manual.byte} maxLength={2} onChange={(e) => setManual({ ...manual, byte: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div>
            <label className="field-label">Masque (hexa)</label>
            <input className="field-control mono" value={manual.mask} maxLength={2} onChange={(e) => setManual({ ...manual, mask: cleanHex(e.target.value, 2) })} />
          </div>
          <div>
            <label className="field-label">Appuyé = (hexa)</label>
            <input className="field-control mono" value={manual.on} maxLength={2} onChange={(e) => setManual({ ...manual, on: cleanHex(e.target.value, 2) })} />
          </div>
          <button className="action-btn" style={{ alignSelf: 'end' }} disabled={busy} onClick={saveManual}><Save size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />Enregistrer</button>
        </div>
        <div className="drive-dim" style={{ marginTop: 6 }}>
          {manual.kind === 'can'
            ? 'Octet 0 = premier octet du message (0 à 7). Appuyé quand (octet ET masque) = valeur. Le boîtier écoute ce message, rien n’est envoyé.'
            : 'Octet 0 = premier octet après l’identifiant dans la réponse. Appuyé quand (octet ET masque) = valeur.'}
        </div>
      </details>
    </div>
  );
}

function PASS_LABEL(tag) {
  return tag === 'on' ? 'pédale enfoncée' : tag === 'off2' ? 'vérification' : 'pédale relâchée';
}
