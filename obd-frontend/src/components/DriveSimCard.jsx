import React, { useEffect, useRef, useState } from 'react';
import { FlaskConical, Play, RotateCcw, Square } from 'lucide-react';
import { apiFetch } from '../api';
import { fmt } from '../lib/scale';
import { gearName } from './DriveCard';

// Simulateur de conduite (obd-backend/drive_sim.js) : une voiture à boîte connue envoie régime
// et vitesse comme le boîtier, pour essayer l'apprentissage des rapports et « Quel rapport
// mettre ? » sans voiture. Trajet automatique, ou régime et vitesse réglés à la main.
// La voiture simulée apprend à part (en mémoire du serveur) : la vraie voiture n'est pas touchée.
const LEARN_MIN_SPEED = 15;
const MIN_RPM = 1000;

export default function DriveSimCard({ liveData, profile, notify, onChanged }) {
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rpm, setRpm] = useState(800);
  const [speed, setSpeed] = useState(0);
  const [lock, setLock] = useState(null);   // rapport tenu : le régime suit la vitesse
  const sendTimer = useRef(null);
  const active = Boolean(view?.active);

  const load = () => apiFetch('/api/obd/simulator/drive').then((j) => setView(j.data || null)).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(load, active ? 2000 : 15000);
    return () => clearInterval(t);
  }, [active]);

  // Valeurs manuelles du serveur au premier affichage
  const seeded = useRef(false);
  useEffect(() => {
    if (view && !seeded.current) {
      seeded.current = true;
      setRpm(view.manual?.rpm ?? 800);
      setSpeed(view.manual?.speed ?? 0);
    }
  }, [view]);

  async function send(patch, quiet = false) {
    if (!quiet) setBusy(true);
    try {
      const j = await apiFetch('/api/obd/simulator/drive', { method: 'POST', body: JSON.stringify(patch) });
      setView(j.data || null);
      if (!quiet && onChanged) onChanged();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      if (!quiet) setBusy(false);
    }
  }

  // Curseurs : envoi groupé (200 ms) pendant qu'on les déplace
  function sendManual(nextRpm, nextSpeed) {
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => send({ rpm: nextRpm, speed: nextSpeed }, true), 200);
  }
  useEffect(() => () => clearTimeout(sendTimer.current), []);

  const box = view?.box || [];
  const kOf = (g) => box.find((b) => b.gear === g)?.k || 0;

  function onSpeed(v) {
    const s = Number(v);
    setSpeed(s);
    let r = rpm;
    if (lock) { r = Math.max(800, Math.round(kOf(lock) * s)); setRpm(r); }
    sendManual(r, s);
  }
  function onRpm(v) {
    const r = Number(v);
    setRpm(r);
    setLock(null);   // régime choisi à la main : plus lié à un rapport
    sendManual(r, speed);
  }
  function engage(g) {
    if (!g) { setLock(null); setRpm(800); sendManual(800, speed); return; }
    setLock(g);
    const r = Math.max(800, Math.round(kOf(g) * speed));
    setRpm(r);
    sendManual(r, speed);
  }

  // Ce que le serveur verra : régime ÷ vitesse, rapport de la boîte simulée correspondant
  const k = speed > 0 ? rpm / speed : null;
  const match = k ? box.find((b) => Math.abs(Math.log(k / b.k)) < 0.03) : null;
  const learnable = speed >= LEARN_MIN_SPEED && rpm >= MIN_RPM;
  let manualNote;
  if (!speed) manualNote = 'À l’arrêt : rien n’est appris.';
  else if (!learnable) manualNote = `Sous ${LEARN_MIN_SPEED} km/h ou ${fmt(MIN_RPM)} tr/min : pas appris (vitesse trop imprécise, ou ralenti).`;
  else if (match) manualNote = `C’est la ${gearName(match.gear)} de la boîte simulée : appris après 4 lectures stables de suite (environ 4 s).`;
  else manualNote = 'Ne correspond à aucun rapport de la boîte simulée : embrayage qui patine. Gardé 4 s, il devient un faux rapport.';

  // Vraie boîte comparée à ce que le serveur a appris (profil de la voiture simulée)
  const learned = profile?.sim ? profile?.table?.gears || [] : [];
  const dropped = profile?.sim ? profile?.table?.dropped || [] : [];
  const last = view?.last;
  const liveSim = active && /Simulateur/.test(String(liveData?.conn_mode || ''));

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><FlaskConical size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Simulateur de conduite</div>
        {active
          ? <span className="card-badge sim">En marche</span>
          : <span className="card-badge" style={{ color: 'var(--text3)' }}>Arrêté</span>}
      </div>
      <div className="drive-dim">
        Une voiture simulée, à boîte connue, envoie le régime et la vitesse comme le boîtier (vitesse au km/h près, comme
        l’OBD). Elle apprend à part : les rapports de la vraie voiture ne sont pas touchés, et rien n’est envoyé à Warsha. Un
        vrai boîtier qui se connecte arrête le simulateur.
      </div>

      <div className="dsim-bar">
        {active ? (
          <button className="topbar-btn" disabled={busy} onClick={() => send({ enabled: false })}><Square size={13} /> Arrêter</button>
        ) : (
          <button className="topbar-btn active" disabled={busy} onClick={() => send({ enabled: true })}><Play size={13} /> Démarrer</button>
        )}
        <div className="dsim-seg" role="group" aria-label="Mode">
          <button className={`topbar-btn ${view?.mode !== 'manual' ? 'active' : ''}`} disabled={busy} onClick={() => send({ mode: 'auto' })}>Trajet automatique</button>
          <button className={`topbar-btn ${view?.mode === 'manual' ? 'active' : ''}`} disabled={busy} onClick={() => send({ mode: 'manual', rpm, speed })}>Régime et vitesse à la main</button>
        </div>
        <button className="topbar-btn" disabled={busy} title="Oublier les rapports appris par la voiture simulée"
          onClick={() => send({ reset: true })}><RotateCcw size={13} /> Réapprendre</button>
      </div>

      <div className="dsim-grid">
        <div>
          <label className="field-label">Rapports de la boîte</label>
          <select className="field-control" value={view?.gears || 5} disabled={busy} onChange={(e) => { setLock(null); send({ gears: Number(e.target.value) }); }}>
            {[4, 5, 6, 7].map((n) => <option key={n} value={n}>{n} rapports</option>)}
          </select>
        </div>
        <div>
          <label className="field-label">Carburant</label>
          <select className="field-control" value={view?.fuel || 'gasoline'} disabled={busy} onChange={(e) => send({ fuel: e.target.value })}>
            <option value="gasoline">Essence</option>
            <option value="diesel">Diesel</option>
          </select>
        </div>
        <label className="dsim-check">
          <input type="checkbox" checked={view?.gearsKnown !== false} disabled={busy} onChange={(e) => send({ gearsKnown: e.target.checked })} />
          <span>Nombre de rapports renseigné<small className="drive-dim">Sans lui, jamais « Exact ».</small></span>
        </label>
        {view?.mode !== 'manual' && (
          <>
            <label className="dsim-check">
              <input type="checkbox" checked={Boolean(view?.slip)} disabled={busy} onChange={(e) => send({ slip: e.target.checked })} />
              <span>Embrayage qui patine au démarrage<small className="drive-dim">1re lâchée sous 15 km/h, 2e qui patine : faux rapport.</small></span>
            </label>
            <div>
              <label className="field-label">Cadence</label>
              <div className="dsim-seg">
                <button className={`topbar-btn ${view?.rate !== 4 ? 'active' : ''}`} disabled={busy} onClick={() => send({ rate: 1 })}>Temps réel</button>
                <button className={`topbar-btn ${view?.rate === 4 ? 'active' : ''}`} disabled={busy} onClick={() => send({ rate: 4 })}>×4</button>
              </div>
            </div>
          </>
        )}
      </div>

      {view?.mode === 'manual' ? (
        <div className="dsim-manual">
          <div className="dsim-slider">
            <label className="field-label" htmlFor="dsim-speed">Vitesse</label>
            <input id="dsim-speed" type="range" min="0" max="200" step="1" value={speed} onChange={(e) => onSpeed(e.target.value)} />
            <strong className="dsim-val">{fmt(speed)} km/h</strong>
          </div>
          <div className="dsim-slider">
            <label className="field-label" htmlFor="dsim-rpm">Régime</label>
            <input id="dsim-rpm" type="range" min="0" max="7000" step="10" value={rpm} onChange={(e) => onRpm(e.target.value)} />
            <strong className="dsim-val">{fmt(rpm)} tr/min</strong>
          </div>
          <div className="dsim-gears">
            <span className="field-label" style={{ margin: 0 }}>Mettre un rapport</span>
            <button className={`topbar-btn ${!lock && rpm <= 900 ? 'active' : ''}`} onClick={() => engage(null)}>N</button>
            {box.map((b) => (
              <button key={b.gear} className={`topbar-btn ${lock === b.gear ? 'active' : ''}`} onClick={() => engage(b.gear)}>{gearName(b.gear)}</button>
            ))}
            <span className="drive-dim">{lock ? `${gearName(lock)} tenue : le régime suit la vitesse.` : 'Régime libre.'}</span>
          </div>
          <div className="dsim-now">
            {k ? <>Régime ÷ vitesse = <strong>{fmt(k, 1)}</strong> tr/min par km/h. {manualNote}</> : manualNote}
          </div>
        </div>
      ) : active && last ? (
        <div className="dsim-now">
          Lecture {view.step}/{view.steps} du trajet n°{view.cycles} : <strong>{last.label}</strong> — {fmt(last.speed)} km/h,{' '}
          {fmt(last.rpm)} tr/min{last.trueGear ? ` (vraie ${gearName(last.trueGear)})` : ''}
        </div>
      ) : null}

      {active && box.length > 0 && (
        <table className="perf-table">
          <thead>
            <tr><th>Rapport</th><th>Vraie boîte simulée</th><th>Appris par le serveur</th><th>Écart</th></tr>
          </thead>
          <tbody>
            {box.map((b) => {
              const g = learned.find((x) => x.gear === b.gear);
              const gap = g ? (g.k / b.k - 1) * 100 : null;
              return (
                <tr key={b.gear}>
                  <td><strong>{gearName(b.gear)}</strong></td>
                  <td>{fmt(b.k, 1)}</td>
                  <td>{g ? (g.learned ? fmt(g.k, 1) : <>≈ {fmt(g.k, 1)} <span className="drive-dim">estimé</span></>) : <span className="drive-dim">pas encore</span>}</td>
                  <td>{gap === null ? '' : `${gap >= 0 ? '+' : ''}${fmt(gap, 1)} %`}</td>
                </tr>
              );
            })}
            {dropped.map((x, i) => (
              <tr key={`d${i}`} className="rev">
                <td>Écarté</td>
                <td colSpan={3}>{fmt(x.k, 1)} tr/min par km/h, vu jusqu’à {fmt(x.v)} km/h : trop proche d’un autre rapport (faux rapport)</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {active && (
        <div className="drive-dim" style={{ marginTop: 6 }}>
          Valeurs en tr/min par km/h. Boîte simulée : rapports {box.map((b) => fmt(b.ratio, 2)).join(' / ')}, pont {fmt(view.final, 2)},
          pneu {view.tire}. {liveSim ? 'Les cartes ci-dessous montrent la voiture simulée.' : 'En attente de la première lecture du simulateur…'} Écart
          positif : la vitesse OBD est tronquée au km/h, le rapport appris est un peu plus court que le vrai (surtout en 1re).
        </div>
      )}
    </div>
  );
}
