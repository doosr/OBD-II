import React, { useEffect, useState } from 'react';
import { Crosshair, CornerDownLeft, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import { fmt } from '../lib/scale';

// Marche arrière : la vitesse OBD n'a pas de signe, la voiture ne dit pas qu'elle recule.
// Deux façons de la reconnaître (obd-backend/drive_profile.js) :
//  B. signal lu dans un calculateur (contacteur de feu de recul, position du levier) : en-tête +
//     requête de lecture constructeur ; le boîtier lit la réponse, le serveur prend un octet,
//     un masque et une valeur. Exact, à trouver une fois par modèle.
//  A. estimation régime ÷ vitesse, avec le rapport de marche arrière, le pont, le pneu et la 1re.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWX';
const hex2 = (n) => (n === null || n === undefined ? '' : Number(n).toString(16).toUpperCase().padStart(2, '0'));
const cleanHex = (s) => String(s || '').toUpperCase().replace(/[^0-9A-F]/g, '');
const bytesOf = (raw) => (String(raw || '').match(/../g) || []).map((h) => parseInt(h, 16));
const spaced = (h) => (cleanHex(h).match(/.{1,2}/g) || []).join(' ');

const SIGNAL_TEXT = {
  off: 'Aucun signal saisi.',
  sim: 'Simulateur : pas de lecture dans une voiture.',
  firmware: 'Le boîtier ne lit pas encore de signal : mettez à jour son firmware.',
  pending: 'Envoyé au boîtier : en attente de sa prochaine lecture…',
  not_read: 'Pas lu en ce moment (40 km/h ou plus, ou voiture non connectée).',
  refused: 'Le calculateur refuse cette requête : identifiant inconnu de ce module, ou protégé.',
  no_answer: 'Pas de réponse : mauvais en-tête de calculateur, ou module sur un autre réseau que la prise OBD.',
  adapter: 'Lecture impossible : voiture non CAN (K-Line) ou adaptateur sans filtre ATCRA.',
  raw: 'Réponse reçue : choisissez l’octet, le masque et la valeur ci-dessous.',
  short: 'Réponse plus courte que l’octet choisi : choisissez un autre octet.'
};

// Signaux déjà relevés sur d'autres voitures de la marque : à confirmer sur la vôtre (deux
// captures, levier ailleurs puis en marche arrière). Lecture seule.
//  vag-dsg : boîte DSG des VW / Audi / Škoda / Seat sur plateforme MQB. Boîte (7E1), 22 38 15,
//            1er octet après l'écho = position du levier. Relevé sur une Golf 7 2016 2.0 TDI à
//            boîte DSG DQ250 (github.com/mrfixpl/MQB-sniffer) ; pas encore vérifié sur une DQ200.
const KNOWN_SIGNALS = [
  {
    id: 'vag-dsg',
    makes: /volkswagen|\bvw\b|audi|skoda|škoda|seat|cupra/i,
    label: 'VW / Audi / Škoda / Seat à boîte DSG (plateforme MQB : Golf 7, A3 8V, Octavia 3, Leon 3…)',
    tx: '7E1', req: '223815', byte: 0, mask: 0xff, value: 0x01,
    positions: { 0: 'P', 1: 'R', 2: 'N', 3: 'D', 4: 'S', 5: 'M' },
    source: 'relevé sur une Golf 7 2016 à boîte DSG DQ250 ; pas encore vérifié sur les autres boîtes DSG (DQ200 7 rapports…)'
  }
];

const RATIO_TEXT = {
  missing: 'Il manque le rapport de marche arrière, le pont ou le pneu (carte « Pneu, roue et vitesse optimale »).',
  no_first: 'Il manque la 1re : saisissez les rapports de boîte, ou roulez quelques secondes en 1re pour qu’elle soit apprise.',
  no_gears: 'Voiture électrique ou boîte CVT : pas de rapport fixe, seul le signal du calculateur marche.'
};

export default function ReverseCard({ liveData, profile, notify, onSaved }) {
  const d = liveData?.drive || null;
  const saved = profile?.transmission?.reverseSignal || null;
  const savedKey = JSON.stringify(saved);
  const [txText, setTxText] = useState('');
  const [reqText, setReqText] = useState('');
  const [byteText, setByteText] = useState('');
  const [maskText, setMaskText] = useState('FF');
  const [valueText, setValueText] = useState('');
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [capOff, setCapOff] = useState('');   // réponse mémorisée hors marche arrière
  const [capOn, setCapOn] = useState('');     // réponse mémorisée en marche arrière

  useEffect(() => {
    setTxText(saved?.tx || '');
    setReqText(saved ? spaced(saved.req) : '');
    setByteText(saved?.byte !== null && saved?.byte !== undefined ? String(saved.byte) : '');
    setMaskText(hex2(saved?.mask ?? 255));
    setValueText(hex2(saved?.value));
    setEdited(false);
  }, [savedKey]);

  const edit = (setter) => (e) => { setter(e.target.value); setEdited(true); };
  const tx = cleanHex(txText), req = cleanHex(reqText);
  const txOk = /^[0-7][0-9A-F]{2}$/.test(tx) || /^18DA[0-9A-F]{2}F1$/.test(tx);
  const reqOk = req.length >= 4 && req.length <= 16 && req.length % 2 === 0 && ['01', '1A', '21', '22'].includes(req.slice(0, 2));
  const mask = maskText.trim() ? parseInt(cleanHex(maskText), 16) : 255;
  const value = valueText.trim() ? parseInt(cleanHex(valueText), 16) : null;
  const byte = byteText === '' ? null : Number(byteText);
  const errors = [];
  if ((txText.trim() || reqText.trim()) && !txOk) errors.push('En-tête : 3 chiffres hexadécimaux de 000 à 7FF (ex. 7E0, 726), ou 18DAxxF1 en 29 bits.');
  if ((txText.trim() || reqText.trim()) && !reqOk) errors.push('Requête : 2 à 8 octets en hexadécimal commençant par 22, 21, 1A ou 01 (lecture seule).');
  if (!(mask >= 1 && mask <= 255)) errors.push('Masque : 01 à FF.');
  if (value !== null && !(value >= 0 && value <= 255)) errors.push('Valeur : 00 à FF.');

  async function save(signal) {
    if (signal && errors.length) { notify(errors[0], 'error'); return; }
    setBusy(true);
    try {
      const json = await apiFetch('/api/obd/vehicle/transmission', {
        method: 'POST',
        body: JSON.stringify({ reverseSignal: signal })
      });
      onSaved(json.drive);
      notify(signal ? 'Signal de marche arrière enregistré, envoyé au boîtier ✓' : 'Signal de marche arrière supprimé ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Erreur enregistrement du signal', 'error');
    } finally {
      setBusy(false);
    }
  }
  const signalNow = () => ({ tx, req, byte, mask, value: value === null ? null : value & mask });

  // ─── État maintenant ───
  const reversing = d?.gear_state === 'reverse';
  const sig = d?.reverse_signal || { st: saved ? 'pending' : 'off' };
  const raw = sig.raw || '';
  const rawBytes = bytesOf(raw);
  let nowText = '—', nowSub = liveData ? 'pas de marche arrière reconnue' : 'en attente du boîtier';
  if (reversing) {
    nowText = 'R';
    nowSub = d.gear_source === 'signal' ? 'lue dans la voiture (calculateur)' : 'estimée régime ÷ vitesse (≈)';
  } else if (sig.st === 'ok') {
    nowText = 'Avant';
    nowSub = 'signal du calculateur : pas en marche arrière';
  }

  // ─── Repérage de l'octet : deux réponses mémorisées, levier ailleurs puis en marche arrière ───
  let found = null;
  if (capOff && capOn) {
    const a = bytesOf(capOff), b = bytesOf(capOn);
    const diffs = [];
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) diffs.push(i);
    if (diffs.length) {
      const i = diffs[0], x = a[i] ^ b[i];
      const oneBit = (x & (x - 1)) === 0;
      found = { i, all: diffs, mask: oneBit ? x : 0xff, value: oneBit ? b[i] & x : b[i], oneBit };
    } else {
      found = { none: true };
    }
  }
  function useFound() {
    setByteText(String(found.i));
    setMaskText(hex2(found.mask));
    setValueText(hex2(found.value));
    setEdited(true);
  }

  // ─── Signal déjà relevé sur une voiture de cette marque (marque inconnue : tous) ───
  const make = String(liveData?.make || '');
  const known = KNOWN_SIGNALS.filter((s) => !make || /^inconnu/i.test(make) || s.makes.test(make));
  function fillKnown(s) {
    setTxText(s.tx);
    setReqText(spaced(s.req));
    setByteText(String(s.byte));
    setMaskText(hex2(s.mask));
    setValueText(hex2(s.value));
    setEdited(true);
  }
  // Signal enregistré = signal connu : position du levier lue (P, R, N, D…)
  const savedKnown = saved ? KNOWN_SIGNALS.find((s) => s.tx === saved.tx && s.req === saved.req) : null;
  const leverByte = savedKnown ? rawBytes[savedKnown.byte] : undefined;
  const lever = leverByte === undefined ? '' : savedKnown.positions[leverByte] || `valeur ${hex2(leverByte)} inconnue`;

  const check = profile?.reverseCheck;
  // Au ralenti, embrayage fermé en marche arrière seulement au-dessus de cette vitesse : plus
  // lentement il patine (régime ÷ vitesse plus grand, proche de la 1re) et le calcul ne la voit pas
  const idle = profile?.idleRpm || 800;
  const vClosed = check?.kR ? idle / check.kR : 0;
  const ratioLine = !check ? '' : check.status === 'ok'
    ? `Prête : en marche arrière ${fmt(check.kR, 1)} tr/min par km/h, en 1re ${fmt(check.k1, 1)} (${check.k1Source === 'appris' ? 'apprise en roulant' : 'saisie'}), écart ${check.gapPct} %. Reconnue seulement embrayage fermé, après 2 à 4 lectures (une toutes les 2 s) : au ralenti (${fmt(idle)} tr/min), à partir de ${fmt(Math.max(5, vClosed), 1)} km/h environ. En reculant plus lentement, l’embrayage patine (boîte DSG ou automatique surtout) et le calcul ne voit pas la marche arrière : seul le signal du calculateur (B) la voit à coup sûr.`
    : check.status === 'too_close'
      ? `Marche arrière et 1re trop proches (${check.gapPct} % d’écart) : le calcul ne peut pas les distinguer. Utilisez le signal du calculateur.`
      : RATIO_TEXT[check.status] || '';

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><CornerDownLeft size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Marche arrière</div>
        {saved && sig.st === 'ok' ? <span className="card-badge ok">Signal lu dans la voiture</span>
          : check?.status === 'ok' ? <span className="card-badge warn">Estimation seulement</span> : null}
      </div>

      <div className="rev-now">
        <div className="drive-gear-value" style={{ color: reversing ? 'var(--orange)' : 'var(--text3)' }}>{nowText}</div>
        <div className="drive-dim">{nowSub}</div>
      </div>
      <div className="drive-dim" style={{ marginTop: 6 }}>
        La vitesse lue par la prise OBD n’a pas de signe : la voiture ne dit pas qu’elle recule. Le signal d’un calculateur
        (B) est exact ; l’estimation (A) sert quand il n’est pas réglé.
      </div>

      <div className="rev-block">
        <div className="drive-specs-title">B. Signal lu dans un calculateur (exact)</div>
        {known.map((s) => (
          <div key={s.id} className="rev-known">
            <strong>Signal connu :</strong> {s.label}. Boîte ({s.tx}), requête {spaced(s.req)}, octet {LETTERS[s.byte]} :{' '}
            {Object.entries(s.positions).map(([v, p]) => `${hex2(v)} = ${p}`).join(', ')}.
            <div className="drive-dim">
              {s.source}. Après « Enregistrer », contact mis, mettez le levier en P puis en R et vérifiez que la lecture suit.
            </div>
            <button className="link-btn" onClick={() => fillKnown(s)}>remplir le formulaire avec ce signal</button>
          </div>
        ))}
        <div className="rev-form">
          <div>
            <label className="field-label">En-tête du calculateur</label>
            <input className="field-control mono" value={txText} onChange={edit(setTxText)} placeholder="7E0" maxLength={8} />
          </div>
          <div>
            <label className="field-label">Requête (lecture)</label>
            <input className="field-control mono" value={reqText} onChange={edit(setReqText)} placeholder="22 xx xx" maxLength={24} />
          </div>
          <div>
            <label className="field-label">Octet de la réponse</label>
            <select className="field-control" value={byteText} onChange={edit(setByteText)}>
              <option value="">à choisir</option>
              {Array.from({ length: Math.max(rawBytes.length, byte !== null ? byte + 1 : 0, 8) }, (_, i) => (
                <option key={i} value={String(i)}>{LETTERS[i]}{rawBytes[i] !== undefined ? ` (${hex2(rawBytes[i])} maintenant)` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Masque (hex)</label>
            <input className="field-control mono" value={maskText} onChange={edit(setMaskText)} placeholder="FF" maxLength={2} />
          </div>
          <div>
            <label className="field-label">Valeur en marche arrière (hex)</label>
            <input className="field-control mono" value={valueText} onChange={edit(setValueText)} placeholder="01" maxLength={2} />
          </div>
          <div className="rev-actions">
            <button className="action-btn" disabled={busy || !edited || !txOk || !reqOk || errors.length > 0} onClick={() => save(signalNow())}>
              <Save size={15} /> Enregistrer
            </button>
            {saved && (
              <button className="topbar-btn" disabled={busy} onClick={() => window.confirm('Supprimer le signal de marche arrière de cette voiture ?') && save(null)}>
                <Trash2 size={13} /> Supprimer
              </button>
            )}
          </div>
        </div>
        {errors.map((e) => <div key={e} className="tire-error">{e}</div>)}

        {saved && (
          <div className="rev-live">
            <div>
              <strong>Lecture :</strong>{' '}
              {sig.st === 'ok' ? (sig.on ? 'marche arrière ✓' : 'pas en marche arrière') : SIGNAL_TEXT[sig.st] || '—'}
              {lever && <> · <strong>levier : {lever}</strong></>}
            </div>
            {raw && (
              <div className="rev-bytes">
                {rawBytes.map((b, i) => (
                  <span key={i} className={`rev-byte${i === byte ? ' sel' : ''}`} title={`Octet ${LETTERS[i]} = ${b} (bits ${b.toString(2).padStart(8, '0')})`}>
                    <small>{LETTERS[i]}</small>{hex2(b)}
                  </span>
                ))}
              </div>
            )}
            <div className="rev-capture">
              <span className="drive-dim">Trouver l’octet : contact mis, levier ailleurs qu’en marche arrière,</span>
              <button className="topbar-btn" disabled={!raw} onClick={() => setCapOff(raw)}><Crosshair size={13} /> 1. mémoriser</button>
              <span className="drive-dim">puis passez la marche arrière,</span>
              <button className="topbar-btn" disabled={!raw || !capOff} onClick={() => setCapOn(raw)}><Crosshair size={13} /> 2. mémoriser</button>
            </div>
            {(capOff || capOn) && (
              <div className="drive-dim mono">
                hors marche arrière : {spaced(capOff) || '—'} · en marche arrière : {spaced(capOn) || '—'}
              </div>
            )}
            {found && (found.none ? (
              <div className="tire-error">Aucun octet n’a changé : ce n’est pas le bon identifiant (ou pas le bon calculateur).</div>
            ) : (
              <div className="rev-found">
                Octet {LETTERS[found.i]} : {hex2(bytesOf(capOff)[found.i])} → {hex2(bytesOf(capOn)[found.i])}
                {found.oneBit ? `, un seul bit (masque ${hex2(found.mask)})` : ', plusieurs bits : valeur entière'}
                {found.all.length > 1 && ` · autres octets changés : ${found.all.slice(1).map((i) => LETTERS[i]).join(', ')} (refaites l’essai : un régime ou une température peut bouger aussi)`}
                <button className="link-btn" onClick={useFound}>utiliser</button>
              </div>
            ))}
          </div>
        )}
        <div className="drive-dim" style={{ marginTop: 6 }}>
          L’identifiant est propre à chaque constructeur : cherchez dans les paramètres en direct de votre valise d’atelier
          (« marche arrière », « contacteur de feu de recul », « position du levier ») ou dans les listes de PID du modèle.
          En-tête : 7E0 pour le moteur, 7E1 pour la boîte automatique ; les autres modules ont l’adresse du constructeur.
          Seules les requêtes de lecture (22, 21, 1A, 01) sont acceptées : rien n’est écrit dans la voiture. Le boîtier lit
          ce signal à chaque cycle sous 40 km/h, aussi contact mis moteur arrêté.
        </div>
      </div>

      <div className="rev-block">
        <div className="drive-specs-title">A. Estimation par régime ÷ vitesse</div>
        <div className={check?.status === 'ok' ? '' : 'drive-dim'}>{ratioLine || 'Chargement…'}</div>
        <div className="drive-dim" style={{ marginTop: 4 }}>
          Limites : pas au ralenti quand l’embrayage patine, pas sous 5 km/h, et parfois trompée en roulant embrayage enfoncé.
          Sert seulement quand le signal du calculateur n’est pas lu.
        </div>
      </div>
    </div>
  );
}
