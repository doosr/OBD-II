import React, { useEffect, useMemo, useState } from 'react';
import { Gauge, Route, TrendingUp } from 'lucide-react';
import { apiFetch } from '../api';
import { hasNum } from '../lib/pids';
import { parseTire } from '../lib/tire';
import DriveCard, { gearName } from './DriveCard';
import XYChart, { CHART_COLORS } from './XYChart';
import { GEAR_SPEEDS, gearsOf } from './EcoDriveCard';
import PowerMapCard from './PowerMapCard';
import TireSpeedCard from './TireSpeedCard';
import ReverseCard from './ReverseCard';
import DriveSimCard from './DriveSimCard';
import { ECO_BAND_FILL, fmt, interp, nearest, niceMax, niceStep, ticks } from '../lib/scale';

// Moteur & boîte : quel rapport mettre (tableau des vitesses), diagramme des vitesses
// (régime selon la vitesse dans chaque rapport), pneu et vitesse optimale, courbe
// caractéristique du moteur (couple et puissance selon le régime) et puissance en temps réel
// (nuage couple × régime). Données : GET /api/obd/drive (drive_profile.js).
const KW_PER_CH = 0.7355;

export default function PerformanceSection({ liveData, streamData, notify }) {
  const [profile, setProfile] = useState(null);
  const [engineHover, setEngineHover] = useState(null);
  const d = liveData?.drive || null;
  const carKey = [liveData?.make, liveData?.model, liveData?.year, liveData?.vin].join('|');
  const learned = d?.gears_learned || 0;

  // Relu quand la voiture change, quand un rapport est appris, et toutes les 15 s (courbe mesurée)
  // (toutes les 3 s pendant le simulateur de conduite, pour suivre l'apprentissage)
  const [reloadTick, setReloadTick] = useState(0);
  const simOn = Boolean(profile?.sim);
  useEffect(() => {
    let alive = true;
    const load = () => apiFetch('/api/obd/drive').then((j) => alive && setProfile(j.data || null)).catch(() => {});
    load();
    const t = setInterval(load, simOn ? 3000 : 15000);
    return () => { alive = false; clearInterval(t); };
  }, [carKey, learned, reloadTick, simOn]);

  return (
    <div>
      <DriveSimCard liveData={liveData} profile={profile} notify={notify} onChanged={() => setReloadTick((n) => n + 1)} />
      <ShiftAdviceCard liveData={liveData} profile={profile} />
      <DriveCard liveData={liveData} notify={notify} />
      <GearDiagramCard liveData={liveData} profile={profile} />
      <TireSpeedCard liveData={liveData} profile={profile} notify={notify} onSaved={(p) => p && setProfile(p)} />
      <ReverseCard liveData={liveData} profile={profile} notify={notify} onSaved={(p) => p && setProfile(p)} />
      <EngineCurveCard liveData={liveData} profile={profile} hover={engineHover} setHover={setEngineHover} />
      <PowerMapCard liveData={liveData} streamData={streamData} profile={profile} />
    </div>
  );
}

// ─── Quel rapport mettre ? ─────────────────────────────────────────────────────
// Pourquoi le tableau n'est pas « Exact » (table.why, drive_profile.js gearTable)
function notExactText(profile) {
  const t = profile?.table || {};
  const sim = Boolean(profile?.sim);
  const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}` : names[0] || '');
  if (t.why === 'gears_unknown') {
    return sim
      ? 'Pas « Exact » : le nombre de rapports n’est pas renseigné (case « Nombre de rapports renseigné » du simulateur).'
      : 'Pas « Exact » : le nombre de rapports de la boîte n’est pas renseigné (onglet Véhicule, « Nombre de rapports »).';
  }
  if (t.why === 'missing') {
    const missing = (t.gears || []).filter((g) => !g.learned).map((g) => `la ${gearName(g.gear)}`);
    return `Pas « Exact » : ${list(missing)} ${missing.length > 1 ? 'n’ont' : 'n’a'} pas encore été ${missing.length > 1 ? 'vues' : 'vue'} au-dessus de 15 km/h et 1 000 tr/min. Roulez quelques secondes à allure stable dans ce rapport.${t.basis === 'entry' ? ` En attendant, ${missing.length > 1 ? 'elles sont calculées' : 'elle est calculée'} avec les rapports de boîte, le pont et le pneu saisis (≈).` : ''}`;
  }
  if (t.why === 'ambiguous') {
    const vals = (t.extra || []).map((c) => fmt(c.k, 1));
    return `Pas « Exact » : ${vals.length > 1 ? `d’autres valeurs de régime ÷ vitesse (${list(vals)} tr/min par km/h) ont été vues` : `une autre valeur de régime ÷ vitesse (${vals[0]} tr/min par km/h) a été vue`} presque aussi souvent que les rapports retenus (${sim ? 'régime choisi à la main avec le curseur' : 'embrayage qui patine longtemps, ou mauvais nombre de rapports'}). Le site a gardé les valeurs dont l’étagement ressemble le plus à une vraie boîte, sans certitude : « Réapprendre » repart de zéro.`;
  }
  return '';
}

function ShiftAdviceCard({ liveData, profile }) {
  const d = liveData?.drive || null;
  const speed = Number(liveData?.speed);
  const moving = hasNum(liveData?.speed) && speed >= 5;
  const automatic = ['auto', 'cvt'].includes(profile?.gearbox || liveData?.gearbox);
  const shifts = profile?.shifts || [];
  const learnedTable = shifts.length > 0;
  const exact = profile?.table?.confidence === 'exact';
  const inGear = d?.gear_state === 'gear' ? d.gear : null;
  const reversing = d?.gear_state === 'reverse';
  const noGears = profile?.noGears;

  // Rapport conseillé maintenant : celui du serveur (appris), sinon le tableau général du boîtier
  const fallbackGears = gearsOf(liveData?.gears);
  const generic = GEAR_SPEEDS[fallbackGears];
  const genericGear = moving ? 1 + generic.filter((v) => speed >= v).length : 1;
  const fromShifts = moving ? shifts.find((r) => speed >= r.from && (r.to === null || speed < r.to)) : null;
  const optimal = d?.optimal_gear || (learnedTable ? fromShifts?.gear || null : genericGear);
  const optimalRpm = d?.optimal_gear ? d.optimal_rpm : null;

  let headline;
  if (noGears) headline = <>{noGears === 'cvt' ? 'Boîte à variation continue' : 'Voiture électrique'} : pas de rapport à choisir</>;
  else if (!liveData) headline = 'En attente du boîtier';
  else if (reversing) {
    headline = (
      <>
        En <span className="perf-hero-gear">marche arrière</span>
        <span className="perf-hero-rpm"> · {d.gear_source === 'signal' ? 'lue dans la voiture' : 'estimée (≈)'}</span>
      </>
    );
  } else if (!moving) headline = <>À l’arrêt : <span className="perf-hero-gear">1re</span> pour démarrer</>;
  else if (optimal) {
    headline = (
      <>
        À {fmt(speed)} km/h, {automatic ? 'rapport idéal' : 'mettez la'} <span className="perf-hero-gear">{gearName(optimal)}</span>
        {optimalRpm ? <span className="perf-hero-rpm"> · {fmt(optimalRpm)} tr/min</span> : null}
      </>
    );
  } else headline = 'Rapport conseillé : roulez un peu pour que la boîte soit apprise';

  let verdict = '';
  if (moving && optimal && inGear && !automatic && !reversing) {
    verdict = inGear === optimal ? '✓ C’est le bon rapport' : inGear < optimal ? `▲ Montez : vous êtes en ${gearName(inGear)}` : `▼ Rétrogradez : vous êtes en ${gearName(inGear)}`;
  }

  // Marche arrière : pas apprise en roulant (la vitesse OBD ne dit pas si la voiture recule) ;
  // calculée avec le rapport de marche arrière, son pont (le 2e s'il y en a deux) et le pneu.
  // Ligne surlignée quand le serveur la reconnaît (signal lu, ou estimation régime ÷ vitesse).
  const tr = profile?.transmission;
  const tireP = parseTire(tr?.tire);
  const revPont = tr?.finalDrive2 || tr?.finalDrive || 0;
  const revK = tr?.reverseRatio && revPont && tireP ? (tr.reverseRatio * revPont) / ((tireP.circumferenceMm / 1e6) * 60) : null;
  const R = profile?.redline || 6000;
  const reverseRow = (cols) => (
    <tr className={reversing ? 'rev cur' : 'rev'}>
      <td><strong>Marche arrière</strong>{reversing && d.gear_source !== 'signal' && <span className="drive-dim"> ≈</span>}</td>
      <td>
        à l’arrêt complet seulement, puis au pas
        {cols === 2 && revK && <span className="drive-dim"> · {fmt(1000 / revK, 1)} km/h à 1 000 tr/min, {fmt(R / revK)} km/h au régime maxi</span>}
      </td>
      {cols === 4 && (
        <>
          <td>{revK ? `démarrage · ${fmt(1000 / revK, 1)} km/h à 1 000 tr/min` : 'démarrage'}</td>
          <td>{revK ? `${fmt(R / revK)} km/h` : '—'}</td>
        </>
      )}
    </tr>
  );

  const band = profile?.band;
  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><Route size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Quel rapport mettre ?</div>
        <span className="card-badges">
          {profile?.sim && <span className="card-badge sim" title="Simulateur de conduite en marche : voiture simulée, pas la vraie">Simulation</span>}
          {learnedTable && (
            <span className={`card-badge ${exact ? 'ok' : 'warn'}`}>
              {exact ? 'Exact pour cette voiture' : `Probable (${profile.table.learned}/${profile.table.total} rapports appris)`}
            </span>
          )}
        </span>
      </div>

      <div className="perf-hero">{headline}</div>
      {verdict && <div className="perf-verdict" style={{ color: inGear === optimal ? 'var(--green)' : 'var(--orange)' }}>{verdict}</div>}
      {automatic && <div className="drive-dim" style={{ textAlign: 'center' }}>Boîte automatique : elle choisit le rapport ; tableau indicatif.</div>}

      {!noGears && (learnedTable ? (
        <table className="perf-table">
          <thead>
            <tr><th>Rapport</th><th>Vitesse conseillée</th><th>Régime en entrant → au passage du suivant</th><th>Vitesse au régime maxi</th></tr>
          </thead>
          <tbody>
            {shifts.map((r) => {
              const cls = [inGear === r.gear ? 'cur' : '', optimal === r.gear ? 'opt' : ''].join(' ').trim();
              return (
                <tr key={r.gear} className={cls}>
                  <td><strong>{gearName(r.gear)}</strong>{!r.learned && <span className="drive-dim" title="Pas encore vu sur cette voiture : estimé"> ≈</span>}</td>
                  <td>{r.to === null ? `dès ${fmt(r.from)} km/h` : `${fmt(r.from)} à ${fmt(r.to)} km/h`}</td>
                  <td>{r.rpmIn ? `${fmt(r.rpmIn)} →` : 'démarrage →'} {r.rpmOut ? `${fmt(r.rpmOut)} tr/min` : 'reste dans ce rapport'}</td>
                  <td>{fmt(r.vmax)} km/h</td>
                </tr>
              );
            })}
            {reverseRow(4)}
          </tbody>
        </table>
      ) : (
        <>
          <table className="perf-table">
            <thead><tr><th>Rapport</th><th>Vitesse conseillée (valeurs générales)</th></tr></thead>
            <tbody>
              {Array.from({ length: fallbackGears }, (_, i) => {
                const from = i === 0 ? 0 : generic[i - 1];
                const to = generic[i];
                return (
                  <tr key={i} className={optimal === i + 1 && moving ? 'opt' : ''}>
                    <td><strong>{gearName(i + 1)}</strong></td>
                    <td>{to === undefined ? `dès ${from} km/h` : `${from} à ${to} km/h`}</td>
                  </tr>
                );
              })}
              {reverseRow(2)}
            </tbody>
          </table>
          <div className="drive-dim" style={{ marginTop: 6 }}>
            Valeurs générales du boîtier ({fallbackGears} rapports{Number(liveData?.gears) >= 4 ? '' : ', par défaut'}). Les vitesses
            exactes de cette voiture s’affichent dès que sa boîte est apprise : roulez quelques secondes à allure stable dans chaque
            rapport.
          </div>
        </>
      ))}
      {learnedTable && band && (
        <div className="drive-dim" style={{ marginTop: 6 }}>
          Règle : le rapport le plus haut qui garde le moteur au-dessus de {fmt(band.lo)} tr/min
          ({band.source === 'couple' ? 'd’après le régime du couple maxi' : profile?.fuel === 'diesel' ? 'diesel' : 'essence'}). En forte
          accélération ou en côte, restez un rapport plus bas. ≈ : rapport pas encore vu sur cette voiture.
        </div>
      )}
      {learnedTable && profile?.table?.dropped?.length > 0 && (
        <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginTop: 4 }}>
          {profile.table.dropped.length === 1 ? 'Un rapport appris a été écarté' : `${profile.table.dropped.length} rapports appris ont été écartés`} :
          trop proche d’un autre pour être un vrai rapport (embrayage qui patine, ou vitesse trop basse pour être
          précise{profile.table.dropped.some((c) => c.v) ? `, vu jusqu’à ${Math.max(...profile.table.dropped.map((c) => c.v || 0))} km/h` : ''}).
          {profile.table.gears?.[0] && !profile.table.gears[0].learned ? ' La 1re n’a pas encore été vue au-dessus de 15 km/h : elle est estimée (≈).' : ''}
        </div>
      )}
      {learnedTable && !exact && notExactText(profile) && (
        <div style={{ color: 'var(--orange)', fontSize: '0.76rem', marginTop: 4 }}>{notExactText(profile)}</div>
      )}
      {!noGears && !revK && (
        <div className="drive-dim" style={{ marginTop: 4 }}>
          Marche arrière : sa vitesse s’affiche quand le rapport de marche arrière, le pont et le pneu sont renseignés (carte
          « Pneu, roue et vitesse optimale » plus bas).
        </div>
      )}
    </div>
  );
}

// ─── Diagramme des vitesses ────────────────────────────────────────────────────
function GearDiagramCard({ liveData, profile }) {
  const d = liveData?.drive || null;
  const table = profile?.table;
  const shifts = profile?.shifts || [];
  const R = profile?.redline || 6000;
  const lo = profile?.band?.lo || 1500;
  const hi = profile?.band?.hi || 2500;
  const idle = profile?.idleRpm || 800;
  const gears = shifts.length ? table.gears : [];
  const inGear = d?.gear_state === 'gear' ? d.gear : null;

  const chart = useMemo(() => {
    if (!gears.length) return null;
    const top = gears[gears.length - 1];
    const xMax = Math.min(niceMax(R / top.k), 260);
    const series = gears.map((g) => {
      const vEnd = Math.min(R / g.k, xMax);
      const cur = g.gear === inGear;
      return {
        id: `g${g.gear}`,
        label: '',
        legend: false,
        color: cur ? CHART_COLORS.blue : CHART_COLORS.ink2,
        width: cur ? 2.5 : 1.25,
        dash: g.learned ? '' : '5 4',
        points: [{ x: 0, y: 0 }, { x: vEnd, y: g.k * vEnd }],
        endLabel: { text: gearName(g.gear), at: { x: vEnd, y: g.k * vEnd } }
      };
    });
    // Passage conseillé : chaque rapport de sa vitesse d'entrée à celle du suivant, puis chute de régime
    const saw = [{ x: idle / gears[0].k, y: idle }];
    shifts.forEach((r, i) => {
      const k = gears[i].k;
      const end = r.to === null ? xMax : r.to;
      saw.push({ x: Math.max(r.from, idle / k), y: k * Math.max(r.from, idle / k) });
      saw.push({ x: end, y: k * end });
      if (r.to !== null) saw.push({ x: end, y: gears[i + 1].k * end });
    });
    series.push({ id: 'saw', label: 'Passage conseillé', color: CHART_COLORS.green, width: 2.25, points: saw });
    series.unshift({ id: 'legend-gear', label: 'Rapport engagé', color: CHART_COLORS.blue, points: [] });
    series.unshift({ id: 'legend-other', label: 'Autres rapports (pointillés : pas encore vus)', color: CHART_COLORS.ink2, points: [] });
    return { xMax, series };
  }, [JSON.stringify(gears), JSON.stringify(shifts), inGear, R, idle]);

  const speed = Number(liveData?.speed), rpm = Number(liveData?.rpm);

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><TrendingUp size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Diagramme des vitesses</div>
      </div>
      {!chart ? (
        <div className="drive-dim">
          {profile?.noGears
            ? 'Sans objet : cette voiture n’a pas de rapports.'
            : 'Le diagramme se trace avec les rapports de cette voiture, appris en roulant (rapport engagé « exact » ou « probable »). Roulez quelques secondes à allure stable dans chaque rapport.'}
        </div>
      ) : (
        <>
          <div className="drive-dim" style={{ marginBottom: 6 }}>
            Régime moteur selon la vitesse, pour chaque rapport de cette voiture. La ligne verte montre quand passer le rapport
            suivant pour rester dans la plage économique.
          </div>
          <XYChart
            ariaLabel="Diagramme des vitesses"
            height={300}
            xDomain={[0, chart.xMax]}
            yDomain={[0, R]}
            xTicks={ticks(0, chart.xMax, niceStep(chart.xMax, 7))}
            yTicks={ticks(0, R, 1000)}
            xFormat={(v) => fmt(v)}
            yFormat={(v) => fmt(v)}
            xLabel="vitesse (km/h)"
            yLabel="régime (tr/min)"
            xStep={5}
            series={chart.series}
            yBands={[{ from: lo, to: hi, color: ECO_BAND_FILL, label: `Plage éco ${fmt(lo)}–${fmt(hi)} tr/min` }]}
            markers={hasNum(liveData?.speed) && hasNum(liveData?.rpm) && speed > 0 ? [{ x: speed, y: rpm, color: CHART_COLORS.blue, label: 'maintenant' }] : []}
            tooltip={(x) => {
              let opt = gears[0];
              gears.forEach((g) => { if (g.k * x >= lo) opt = g; });
              return {
                title: `${fmt(x)} km/h`,
                rows: gears.map((g) => ({
                  label: `${gearName(g.gear)}${g === opt ? ' ✓ conseillé' : ''}${g.gear === inGear ? ' (engagé)' : ''}`,
                  value: g.k * x > R ? 'au-delà du régime maxi' : `${fmt(Math.round(g.k * x / 10) * 10)} tr/min`,
                  color: g === opt ? CHART_COLORS.green : g.gear === inGear ? CHART_COLORS.blue : CHART_COLORS.ink2,
                  dash: g.learned ? '' : '5 4'
                }))
              };
            }}
          />
          <div className="drive-dim" style={{ marginTop: 4 }}>
            Régime maxi {fmt(R)} tr/min ({profile?.specCurve ? 'd’après la puissance maxi' : 'estimé'}). Survolez le graphique, ou
            utilisez les flèches du clavier, pour lire le régime de chaque rapport à une vitesse.
          </div>
        </>
      )}
    </div>
  );
}

// ─── Courbe caractéristique du moteur ──────────────────────────────────────────
function EngineCurveCard({ liveData, profile, hover, setHover }) {
  const d = liveData?.drive || null;
  const spec = profile?.specCurve || null;
  const meas = profile?.measuredCurve || [];
  const R = profile?.redline || 6000;
  const idle = profile?.idleRpm || 800;
  const band = profile?.band;
  const ref = profile?.refTorqueNm || 0;

  if (!spec && !meas.length) {
    return (
      <div className="card">
        <div className="card-header">
          <div className="card-title"><Gauge size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Courbe caractéristique du moteur</div>
        </div>
        <div className="drive-dim">
          Pour tracer la courbe : renseignez dans l’onglet Véhicule la puissance maxi et son régime (carte grise P.2 et P.4) et le
          couple maxi et son régime (fiche constructeur). Si la voiture donne son couple (PID 62 et 63), la courbe mesurée s’ajoute
          en roulant{ref ? ` (couple de référence lu : ${fmt(ref)} N·m)` : ''}.
        </div>
      </div>
    );
  }

  const tMax = Math.max(spec?.torqueNm || 0, ...meas.map((p) => p.torqueNm), ref);
  const pMax = Math.max(spec?.powerKw || 0, ...meas.map((p) => p.powerKw));
  const yT = niceMax(tMax * 1.12), yP = niceMax(pMax * 1.12);
  const xTicks = ticks(1000, R, R > 5000 ? 1000 : 500);
  const bands = band ? [{ from: band.lo, to: band.hi, color: ECO_BAND_FILL, label: `Plage éco ${fmt(band.lo)}–${fmt(band.hi)} tr/min` }] : [];

  const mk = (key) => {
    const s = [];
    if (spec) s.push({ id: 'spec', label: 'Constructeur (forme approchée)', color: CHART_COLORS.orange, dash: '6 4', points: spec.points.map((p) => ({ x: p.rpm, y: p[key] })), endLabel: { text: 'constructeur' } });
    if (meas.length) s.push({ id: 'meas', label: 'Mesuré sur cette voiture (PID 62 × 63)', color: CHART_COLORS.blue, dots: meas.length < 30, points: meas.map((p) => ({ x: p.rpm, y: p[key] })), endLabel: { text: 'mesuré' } });
    return s;
  };
  const tip = (key, unit, dec) => (x) => {
    const rows = [];
    if (spec) rows.push({ label: 'Constructeur', value: hasNum(interp(spec.points, x, key)) ? `${fmt(interp(spec.points, x, key), dec)} ${unit}` : '—', color: CHART_COLORS.orange, dash: '6 4' });
    if (meas.length) rows.push({ label: 'Mesuré', value: hasNum(nearest(meas, x, key)) ? `${fmt(nearest(meas, x, key), dec)} ${unit}` : 'pas de mesure à ce régime', color: CHART_COLORS.blue });
    return { title: `${fmt(Math.round(x / 50) * 50)} tr/min`, rows };
  };
  const rpm = Number(liveData?.rpm);
  const nowT = hasNum(d?.torque_nm) && rpm > 0 ? [{ x: rpm, y: d.torque_nm, color: CHART_COLORS.blue, label: 'maintenant' }] : [];
  const nowP = hasNum(d?.power_kw) && rpm > 0 ? [{ x: rpm, y: d.power_kw, color: CHART_COLORS.blue, label: 'maintenant' }] : [];
  const rows = ticks(1000, R, 500);

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><Gauge size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Courbe caractéristique du moteur</div>
      </div>

      {spec && (
        <div className="perf-specline">
          Couple maxi <strong>{fmt(spec.torqueNm)} N·m</strong>{' '}
          {spec.torqueRpm[0] === spec.torqueRpm[1] ? `à ${fmt(spec.torqueRpm[0])}` : `de ${fmt(spec.torqueRpm[0])} à ${fmt(spec.torqueRpm[1])}`} tr/min ·
          Puissance maxi <strong>{fmt(spec.powerKw)} kW ({fmt(spec.powerKw / KW_PER_CH)} ch)</strong>{' '}
          {spec.powerRpm[0] === spec.powerRpm[1] ? `à ${fmt(spec.powerRpm[0])}` : `de ${fmt(spec.powerRpm[0])} à ${fmt(spec.powerRpm[1])}`} tr/min
          {spec.adjusted && (
            <div style={{ color: 'var(--orange)', marginTop: 4 }}>
              ⚠ Avec ce couple maxi, la puissance maxi n’est possible qu’à partir de {fmt(spec.powerRpm[0])} tr/min : vérifiez les valeurs
              saisies dans l’onglet Véhicule.
            </div>
          )}
        </div>
      )}

      <div className="perf-chart-title">Couple (N·m)</div>
      <XYChart
        ariaLabel="Couple selon le régime"
        height={230}
        xDomain={[idle, R]}
        yDomain={[0, yT]}
        xTicks={xTicks}
        yTicks={ticks(0, yT, niceStep(yT, 5))}
        xFormat={(v) => fmt(v)}
        yFormat={(v) => fmt(v)}
        xLabel="régime (tr/min)"
        series={mk('torqueNm')}
        xBands={bands}
        markers={nowT}
        hoverX={hover}
        onHoverX={setHover}
        xStep={100}
        rightMargin={92}
        tooltip={tip('torqueNm', 'N·m', 0)}
      />

      <div className="perf-chart-title" style={{ marginTop: 10 }}>Puissance (kW)</div>
      <XYChart
        ariaLabel="Puissance selon le régime"
        height={230}
        xDomain={[idle, R]}
        yDomain={[0, yP]}
        xTicks={xTicks}
        yTicks={ticks(0, yP, niceStep(yP, 5))}
        xFormat={(v) => fmt(v)}
        yFormat={(v) => fmt(v)}
        xLabel="régime (tr/min)"
        series={mk('powerKw')}
        xBands={bands}
        markers={nowP}
        hoverX={hover}
        onHoverX={setHover}
        xStep={100}
        rightMargin={92}
        tooltip={tip('powerKw', 'kW', 1)}
      />

      <div className="drive-dim" style={{ marginTop: 6 }}>
        {spec && 'Courbe constructeur : elle passe exactement par le couple maxi et la puissance maxi saisis ; entre ces points, sa forme est celle d’un moteur courant (approximation, pas une mesure). '}
        {meas.length > 0
          ? `Courbe mesurée : couple le plus haut calculé par le moteur, par tranche de 250 tr/min (${meas.length} tranches). Pour mesurer le maxi, accélérez franchement, pied au plancher, sur toute la plage de régime.`
          : ref ? '' : 'Pas de courbe mesurée : cette voiture ne donne pas son couple (PID 62 / 63), ou le boîtier n’est pas encore mis à jour.'}
      </div>

      <details style={{ marginTop: 8 }}>
        <summary className="drive-dim" style={{ cursor: 'pointer' }}>Voir le tableau des valeurs</summary>
        <table className="perf-table" style={{ marginTop: 6 }}>
          <thead>
            <tr><th>Régime</th>{spec && <><th>Couple constructeur</th><th>Puissance constructeur</th></>}{meas.length > 0 && <><th>Couple mesuré</th><th>Puissance mesurée</th></>}</tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n}>
                <td>{fmt(n)} tr/min</td>
                {spec && <><td>{fmt(interp(spec.points, n, 'torqueNm'))} N·m</td><td>{fmt(interp(spec.points, n, 'powerKw'), 1)} kW</td></>}
                {meas.length > 0 && <><td>{hasNum(nearest(meas, n, 'torqueNm', 250)) ? `${fmt(nearest(meas, n, 'torqueNm', 250))} N·m` : '—'}</td><td>{hasNum(nearest(meas, n, 'powerKw', 250)) ? `${fmt(nearest(meas, n, 'powerKw', 250), 1)} kW` : '—'}</td></>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
