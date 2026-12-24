import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CircleCheck, Crosshair, OctagonAlert, TriangleAlert, X } from 'lucide-react';
import TwinView from './TwinView';
import GearTimeline from './GearTimeline';
import { TwinRoadOverlay, TwinRoadPanel, WeatherBadge } from './TwinRoad';
import { TwinTripPanel, TwinTripRibbon, useTwinTrip } from './TwinTrip';
import { GearStrip, ShiftBanner, SystemsGrid, TwinHud, TwinLegend, TwinToolbar } from './TwinOverlay';
import { faultsByPart, partLabel } from '../lib/dtcLocation';
import { shiftHistory } from '../lib/gearShifts';
import { faultSignature, gearDisplay, gearName, liveStatus, systemStatus, twinLive, twinSetup } from '../lib/twin';
import { hasNum } from '../lib/pids';
import { useFullscreen } from '../lib/fullscreen';

// Page « Jumeau numérique » : voiture 3D avec l'endroit de chaque code défaut, l'état de chaque
// système, le rapport engagé (levier, boîte qui s'illumine à chaque passage) et la frise des passages.

const STATUS = { confirmed: 'Confirmé', pending: 'En attente', permanent: 'Permanent', present: 'Présent' };
const fmtInt = (x) => (hasNum(x) ? Math.round(Number(x)).toLocaleString('fr-FR') : '—');
const fmtTime = (t) => {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('fr-FR');
};
const gearText = (g) => (typeof g === 'number' ? gearName(g) : String(g));

// Nouveau rendu toutes les 5 s : « En direct » passe à « Hors ligne » sans nouvelle trame
function useTick(ms) {
  const [, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export function LivePill({ liveData }) {
  useTick(5000);
  const st = liveStatus(liveData);
  return (
    <span className={`twin-live ${st.live ? 'on' : 'off'}`}>
      <i />{st.label}
    </span>
  );
}

export function vehicleName(liveData, activeVehicle) {
  return [liveData?.make || activeVehicle?.make, liveData?.model || activeVehicle?.model, liveData?.year || activeVehicle?.year]
    .filter((x) => x && x !== 'Inconnu' && x !== '—').join(' ');
}

function FaultCard({ p, selected, onClick }) {
  const LevelIcon = p.level === 'critical' ? OctagonAlert : TriangleAlert;
  return (
    <div className={`twin-part ${p.level}${selected ? ' sel' : ''}`} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}>
      <div className="twin-part-title">
        <span className="twin-part-name"><LevelIcon size={14} /> {p.label}</span>
        <span className="twin-part-level">{p.level === 'critical' ? 'Critique' : 'Alerte'} · {p.codes.length}</span>
      </div>
      {p.codes.map((c, i) => (
        <div key={`${c.code}-${i}`} className="twin-code">
          <span className="twin-code-id">{c.full || c.code}</span>
          <span className="twin-code-desc">{c.desc || 'Code défaut'}</span>
          <div className="twin-code-meta">
            {[STATUS[c.status], c.source, c.loc.gear ? c.loc.label : '', c.loc.exact ? '' : 'emplacement probable']
              .filter(Boolean).join(' · ')}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function TwinSection({ liveData, streamData, activeVehicle, onOpenDtc, onOpenMap }) {
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('xray');
  const [view, setView] = useState('iso');
  const [viewKey, setViewKey] = useState(0);
  const [autoRotate, setAutoRotate] = useState(false);

  const sig = faultSignature(liveData);
  const faults = useMemo(() => faultsByPart(liveData), [sig]);
  const systems = useMemo(() => systemStatus(faults), [faults]);
  const setup = twinSetup(liveData, activeVehicle, faults);
  // Panneaux et dangers du trajet (même lecture que la page Carte)
  const { trip, route } = useTwinTrip();
  // Scène en plein écran (bouton de la barre de vue, Échap pour sortir)
  const stageRef = useRef(null);
  const [full, toggleFull] = useFullscreen(stageRef);
  const gd = gearDisplay(liveData);
  const shifts = useMemo(() => shiftHistory(streamData), [streamData]);
  const gearShifts = shifts.filter((s) => s.kind !== 'lever');
  const ups = gearShifts.filter((s) => s.kind === 'up');
  const upRpm = ups.filter((s) => hasNum(s.rpm));
  const avgUpRpm = upRpm.length ? upRpm.reduce((a, s) => a + s.rpm, 0) / upRpm.length : null;
  const lastShift = gearShifts[0];

  const list = Object.values(faults).sort((a, b) => (a.level === b.level ? a.label.localeCompare(b.label) : a.level === 'critical' ? -1 : 1));
  const codeCount = list.reduce((n, p) => n + p.codes.length, 0);
  const critical = list.filter((p) => p.level === 'critical').length;
  const car = vehicleName(liveData, activeVehicle);
  const goView = (v) => { setView(v); setViewKey((k) => k + 1); };
  const pick = (part) => setSelected((cur) => (cur === part ? null : part));
  const selFault = selected ? faults[selected] : null;

  return (
    <div className="twin-page">
      <div className={`card twin-hero${full === 'css' ? ' full-host' : ''}`}>
        <div className="twin-head">
          <div className="twin-head-title">
            <span className="twin-head-icon">🧬</span>
            <div>
              <h2>Jumeau numérique</h2>
              <p>{car || 'Véhicule connecté'} · {setup.cyl} cylindres{setup.banks > 1 ? ' en V' : ''} · boîte {setup.autoBox ? 'automatique' : 'manuelle'}</p>
            </div>
          </div>
          <div className="twin-head-badges">
            <LivePill liveData={liveData} />
            <span className={`twin-badge ${critical ? 'critical' : codeCount ? 'warning' : 'ok'}`}>
              {critical ? <OctagonAlert size={13} /> : codeCount ? <TriangleAlert size={13} /> : <CircleCheck size={13} />}
              {codeCount ? `${codeCount} code${codeCount > 1 ? 's' : ''} · ${list.length} pièce${list.length > 1 ? 's' : ''}` : 'Aucun code défaut'}
            </span>
            {liveData && (
              <span className={`twin-badge ${liveData.mil ? 'critical' : 'ok'}`}>
                {liveData.mil ? <TriangleAlert size={13} /> : <CircleCheck size={13} />} Voyant moteur {liveData.mil ? 'allumé' : 'éteint'}
              </span>
            )}
            <WeatherBadge liveData={liveData} />
          </div>
        </div>

        <div className="twin-layout">
          <div ref={stageRef} className={`twin-stage${full ? ' full' : ''}${full === 'css' ? ' full-css' : ''}`}>
            <TwinToolbar
              mode={mode}
              setMode={setMode}
              onView={goView}
              autoRotate={autoRotate}
              setAutoRotate={setAutoRotate}
              onReset={() => { setSelected(null); goView('iso'); }}
              full={full}
              onFull={toggleFull}
            />
            <div className="twin-view">
              <TwinView
                faults={faults}
                selected={selected}
                onSelect={(p) => setSelected(p)}
                live={twinLive(liveData, gd)}
                mode={mode}
                view={view}
                viewKey={viewKey}
                autoRotate={autoRotate}
                height={full ? '100%' : 'min(74vh, clamp(360px, 58vw, 600px))'}
                {...setup}
              />
              <TwinHud liveData={liveData} />
              <TwinRoadOverlay liveData={liveData} />
              <TwinTripRibbon trip={trip} route={route} />
              <ShiftBanner liveData={liveData} />
              <GearStrip liveData={liveData} autoBox={setup.autoBox} gearsTotal={setup.gearsTotal} />
              <TwinLegend />
            </div>
          </div>

          <aside className="twin-side">
            <section className="twin-panel">
              <div className="twin-panel-head">
                <span>État des systèmes</span>
                <span className="twin-panel-sub">{systems.filter((s) => s.level === 'ok').length}/{systems.length} OK</span>
              </div>
              <SystemsGrid systems={systems} liveData={liveData} onPick={(s) => setSelected(s.target)} />
            </section>

            <TwinRoadPanel onOpenMap={onOpenMap} liveData={liveData} />
            <TwinTripPanel trip={trip} route={route} onOpenMap={onOpenMap} />

            <section className="twin-panel grow">
              <div className="twin-panel-head">
                <span>Codes défaut localisés</span>
                {onOpenDtc && list.length > 0 && (
                  <button type="button" className="twin-link" onClick={onOpenDtc}>Causes et effacement <ArrowRight size={12} /></button>
                )}
              </div>
              {selected && !selFault && (
                <div className="twin-part sel">
                  <div className="twin-part-title">
                    <span className="twin-part-name"><Crosshair size={14} /> {partLabel(selected)}</span>
                    <button type="button" className="twin-icon-btn" onClick={() => setSelected(null)} title="Désélectionner"><X size={13} /></button>
                  </div>
                  <div className="twin-code-ok"><CircleCheck size={13} /> Aucun code défaut sur cette pièce.</div>
                </div>
              )}
              {list.length === 0 ? (
                <div className="twin-empty">
                  <CircleCheck size={28} />
                  <strong>Aucun code défaut</strong>
                  <span>Dernière lecture{liveData?.modules?.length ? ' du moteur et des calculateurs' : ''} sans défaut. Une pièce en défaut s’allume en rouge ou orange sur la voiture.</span>
                </div>
              ) : (
                <div className="twin-faults">
                  {list.map((p) => <FaultCard key={p.part} p={p} selected={selected === p.part} onClick={() => pick(p.part)} />)}
                </div>
              )}
            </section>
          </aside>
        </div>

        <div className="twin-note">
          Dessin générique (traction, moteur transversal, conduite à gauche). L’emplacement suit la norme du code
          (SAE J2012 : P0302 = cylindre 2, P0136 = sonde O2 aval banc 1, C0035 = roue avant gauche…) et sa description ;
          sur votre voiture la pièce peut se trouver ailleurs. Roues, allumage, ventilateur, batterie, flux et levier suivent les valeurs lues en direct.
        </div>
      </div>

      <div className="card">
        <div className="twin-head">
          <div className="twin-head-title">
            <span className="twin-head-icon">🔀</span>
            <div>
              <h2>Changements de rapport</h2>
              <p>{gd.label}{lastShift ? ` · dernier passage ${gearText(lastShift.from)} → ${gearText(lastShift.to)} à ${fmtTime(lastShift.t)}` : ''}</p>
            </div>
          </div>
        </div>

        <div className="twin-kpis">
          <div className="twin-kpi"><span>Rapport engagé</span><strong className="cyan">{gd.big}</strong></div>
          <div className="twin-kpi"><span>Montées</span><strong>{ups.length}</strong><em className="twin-up">▲</em></div>
          <div className="twin-kpi"><span>Descentes</span><strong>{gearShifts.length - ups.length}</strong><em className="twin-down">▼</em></div>
          <div className="twin-kpi"><span>Régime moyen à la montée</span><strong>{avgUpRpm !== null ? fmtInt(avgUpRpm) : '—'}</strong><em>tr/min</em></div>
        </div>

        <GearTimeline streamData={streamData} gearsTotal={setup.gearsTotal} />

        {shifts.length === 0 ? (
          <div className="twin-empty inline">
            Aucun changement de rapport dans l’historique des trames (les dernières minutes).
            {liveData?.drive?.gear_state === 'learning'
              ? ' La boîte est en cours d’apprentissage : roulez quelques secondes à allure stable dans chaque rapport (page Moteur & Boîte).'
              : ' Le rapport engagé vient du calculateur (PID A4) ou du rapport régime ÷ vitesse appris en roulant.'}
          </div>
        ) : (
          <div className="twin-table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Heure</th>
                  <th>Passage</th>
                  <th>Régime au passage</th>
                  <th>Vitesse</th>
                  <th>Régime après</th>
                </tr>
              </thead>
              <tbody>
                {shifts.map((s, i) => (
                  <tr key={`${s.t}-${i}`}>
                    <td className="mono">{fmtTime(s.t)}</td>
                    <td>
                      {s.kind === 'lever' ? (
                        <span>⇄ Levier {s.from} → {s.to}</span>
                      ) : (
                        <strong className={s.kind === 'up' ? 'twin-up' : 'twin-down'}>
                          {s.kind === 'up' ? '▲' : '▼'} {gearText(s.from)} → {gearText(s.to)}
                        </strong>
                      )}
                    </td>
                    <td className="mono">{s.kind === 'lever' ? '—' : `${fmtInt(s.rpm)} tr/min`}</td>
                    <td className="mono">{hasNum(s.speed) ? `${fmtInt(s.speed)} km/h` : '—'}</td>
                    <td className="mono">{s.kind === 'lever' ? '—' : `${fmtInt(s.rpmAfter)} tr/min`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
