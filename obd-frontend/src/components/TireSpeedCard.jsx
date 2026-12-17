import React, { useEffect, useState } from 'react';
import { CircleDot, Save } from 'lucide-react';
import { apiFetch } from '../api';
import { hasNum } from '../lib/pids';
import { TIRE_SIZES, parseRatio, parseRatios, parseTire, totalRatioFromK } from '../lib/tire';
import { ECO_BAND_FILL, fmt, niceMax, niceStep, rpmRange, ticks } from '../lib/scale';
import { gearName } from './DriveCard';
import XYChart, { CHART_COLORS } from './XYChart';

// Pneu, roue et vitesse optimale. La référence du pneu donne les dimensions de la roue et sa
// circonférence de roulement ; avec la démultiplication de chaque rapport (boîte × pont) :
//   vitesse (km/h) = régime × circonférence (m) × 60 ÷ (1 000 × démultiplication)
// Démultiplication : rapports constructeur saisis, sinon déduite des rapports appris en roulant.
// Plage d'utilisation d'un rapport : moteur entre le régime de couple maxi et celui de puissance
// maxi, sinon dans la plage économique.
// Passage optimal du rapport i au rapport i+1 (formules du cours), t = 1 ÷ (boîte × pont) :
//   V optimale i→i+1 = 2 × π × R roue × t(i+1) × N couple maxi × 60 ÷ 1 000   (km/h, R en m)
//   N optimale i→i+1 = V optimale × 1 000 ÷ (2 × π × R roue × t(i) × 60)       (tr/min)
// Passé à cette vitesse, le moteur retombe au régime de couple maxi dans le rapport suivant.
const ETA = 0.9;   // rendement de transmission supposé (boîte + pont)
const LIMIT_FILL = 'rgba(255, 82, 82, 0.10)';
const LIMIT_BORDER = 'rgba(255, 82, 82, 0.55)';
const EMPTY = { tire: '', gearRatios: [], finalDrive: 0, finalDrive2: 0, finalDriveSplit: 0, reverseRatio: 0 };
const ratioText = (r) => String(r).replace('.', ',');
const mm = (x, d = 0) => `${fmt(x, d)} mm`;

export default function TireSpeedCard({ liveData, profile, notify, onSaved }) {
  const saved = profile?.transmission || EMPTY;
  const savedKey = JSON.stringify(saved);
  const [tireText, setTireText] = useState('');
  const [ratiosText, setRatiosText] = useState('');
  const [fdText, setFdText] = useState('');
  // Boîte à double embrayage (DCT 7) : deux ponts, le pont 1 jusqu'au rapport « split »,
  // le pont 2 ensuite et pour la marche arrière. Boîte manuelle / automatique classique : un pont.
  const [ponts, setPonts] = useState('1');
  const [fd2Text, setFd2Text] = useState('');
  const [splitText, setSplitText] = useState('4');
  const [revText, setRevText] = useState('');
  // Formules du passage optimal : régime de couple maxi (fiche du véhicule, modifiable ici) et
  // rayon de roue (de roulement, ou libre comme dans le cours) pour tous les calculs de la carte
  const tqRange = rpmRange(profile?.specs?.torqueRpm);
  const nCmaxDefault = tqRange ? tqRange[0] : 0;
  const [nCmaxText, setNCmaxText] = useState('');
  const [rMode, setRMode] = useState('roulement');
  useEffect(() => { setNCmaxText(nCmaxDefault ? String(nCmaxDefault) : ''); }, [nCmaxDefault]);
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const autoBox = profile?.gearbox === 'auto';
  const cvtBox = profile?.gearbox === 'cvt';

  // Valeurs enregistrées pour cette voiture (relues quand la voiture change ou après un enregistrement)
  useEffect(() => {
    setTireText(saved.tire || '');
    setRatiosText((saved.gearRatios || []).map(ratioText).join(' '));
    setFdText(saved.finalDrive ? ratioText(saved.finalDrive) : '');
    // Rien d'enregistré : deux ponts proposés pour une boîte automatique (DCT), un pour une manuelle
    setPonts(saved.finalDrive2 || (!saved.finalDrive && autoBox) ? '2' : '1');
    setFd2Text(saved.finalDrive2 ? ratioText(saved.finalDrive2) : '');
    setSplitText(String(saved.finalDriveSplit || 4));
    setRevText(saved.reverseRatio ? ratioText(saved.reverseRatio) : '');
    setEdited(false);
  }, [savedKey, autoBox]);

  const edit = (setter) => (e) => { setter(e.target.value); setEdited(true); };
  const tire = parseTire(tireText);
  const ratios = parseRatios(ratiosText);   // [] non renseigné, null illisible
  const two = ponts === '2';
  const nG = ratios?.length || (two ? 7 : 6);
  const split = Math.max(1, Math.min(Number(splitText) || 4, nG - 1));
  const fd = parseRatio(fdText);            // 0 non renseigné, null illisible
  const fd2 = two ? parseRatio(fd2Text) : 0;
  const rev = parseRatio(revText, 0.3, 8);
  const errors = [];
  if (tireText.trim() && !tire) errors.push('Pneu : référence illisible (exemple : 205/55 R16 91V).');
  if (ratios === null) errors.push('Rapports de boîte : 1 à 10 nombres entre 0,3 et 8, séparés par des espaces, 1re en premier.');
  if (fd === null) errors.push(`${two ? 'Pont 1' : 'Pont'} : un nombre entre 1,5 et 8.`);
  if (fd2 === null) errors.push('Pont 2 : un nombre entre 1,5 et 8.');
  if (two && fd2 > 0 && !fd) errors.push('Renseignez aussi le pont 1.');
  if (two && ratios?.length === 1) errors.push('Deux ponts : saisissez au moins 2 rapports de boîte.');
  if (rev === null) errors.push('Marche arrière : un nombre entre 0,3 et 8.');

  async function save() {
    if (errors.length) { notify(errors[0], 'error'); return; }
    setBusy(true);
    try {
      const json = await apiFetch('/api/obd/vehicle/transmission', {
        method: 'POST',
        body: JSON.stringify({
          tire: tire ? tire.ref : '',
          gearRatios: ratios || [],
          finalDrive: fd || 0,
          finalDrive2: two ? fd2 || 0 : 0,
          finalDriveSplit: two ? split : 0,
          reverseRatio: rev || 0
        })
      });
      onSaved(json.drive);
      notify('Pneu et rapports enregistrés pour cette voiture ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Erreur enregistrement du pneu', 'error');
    } finally {
      setBusy(false);
    }
  }

  // ─── Démultiplication de chaque rapport ───
  const Rmm = tire ? (rMode === 'libre' ? tire.radiusMm : tire.rollingRadiusMm) : 0;
  const C = 2 * Math.PI * Rmm;   // mm parcourus en un tour de roue
  const table = profile?.table;
  const learnedOk = Boolean(table?.gears?.length) && ['exact', 'probable'].includes(table.confidence);
  const makerOk = Boolean(ratios?.length) && fd > 0 && (!two || fd2 > 0);
  // Pont de chaque rapport : pont 1 jusqu'au rapport « split », pont 2 ensuite (deux ponts)
  const pontOf = (gear) => (two && gear > split ? 2 : 1);
  const fdOfPont = (p) => (p === 2 ? fd2 : fd);
  const kOf = (total) => total / ((C / 1e6) * 60);
  let gears = [];
  let source = '';
  if (tire && makerOk) {
    source = 'constructeur';
    const comparable = learnedOk && table.gears.length === ratios.length;
    gears = ratios.map((r, i) => {
      const pont = pontOf(i + 1);
      const total = r * fdOfPont(pont);
      const lg = comparable ? table.gears[i] : null;
      return { gear: i + 1, box: r, pont, fdv: fdOfPont(pont), total, k: kOf(total), kMeas: lg?.learned ? lg.k : null, learned: true };
    });
  } else if (tire && learnedOk) {
    source = 'appris';
    gears = table.gears.map((g) => ({ gear: g.gear, total: totalRatioFromK(g.k, C), k: g.k, kMeas: null, learned: g.learned }));
  }
  const compare = gears.some((g) => g.kMeas);
  // Marche arrière : sur le pont 2 s'il y en a deux (pas de vitesse optimale, hors courbe)
  const reverse = tire && makerOk && rev > 0
    ? { box: rev, pont: two ? 2 : 1, fdv: fdOfPont(two ? 2 : 1), total: rev * fdOfPont(two ? 2 : 1) }
    : null;
  if (reverse) reverse.k = kOf(reverse.total);

  // Plage d'utilisation du moteur
  const spec = profile?.specCurve || null;
  const band = profile?.band || { lo: 1500, hi: 2500 };
  const zone = spec
    ? { lo: spec.torqueRpm[0], hi: Math.max(spec.powerRpm[0], spec.torqueRpm[0] + 300), spec: true }
    : { lo: band.lo, hi: band.hi, spec: false };
  const R = profile?.redline || 6000;

  // Passage optimal de chaque rapport au suivant (formules du cours)
  const nCmax = Number(nCmaxText) >= 500 && Number(nCmaxText) <= 9000 ? Number(nCmaxText) : null;
  const Rm = Rmm / 1000;
  const shifts = nCmax && Rm && gears.length >= 2
    ? gears.slice(0, -1).map((g, i) => {
      const next = gears[i + 1];
      const tI = 1 / g.total, tN = 1 / next.total;
      const v = (2 * Math.PI * Rm * tN * nCmax * 60) / 1000;
      const n = (v * 1000) / (2 * Math.PI * Rm * tI * 60);
      return { from: g.gear, to: next.gear, tI, tN, v, n, learned: g.learned && next.learned };
    })
    : [];

  // ─── Maintenant ───
  const speed = Number(liveData?.speed), rpm = Number(liveData?.rpm);
  const speedOk = hasNum(liveData?.speed);
  const wheelRpm = tire && speedOk ? speed / ((C / 1e6) * 60) : null;
  const totalNow = wheelRpm && speed >= 5 && rpm > 0 ? rpm / wheelRpm : null;
  // Marche arrière reconnue par le serveur (signal du calculateur ou estimation) : pas de rapport avant
  const reversing = liveData?.drive?.gear_state === 'reverse';
  let engaged = null;
  if (totalNow && !reversing) {
    for (const g of gears) {
      const d = Math.abs(Math.log(rpm / speed / (g.kMeas || g.k)));
      if (d <= Math.log(1.08) && (!engaged || d < engaged.d)) engaged = { ...g, d };
    }
  }
  // Rapports pas encore connus : vitesse optimale du rapport du moment, d'après régime ÷ vitesse.
  // Seulement embrayé en roulant : régime ≥ 1 100 tr/min et démultiplication plausible (2 à 20)
  const liveK = !engaged && !reversing && totalNow && rpm >= 1100 && totalNow >= 2 && totalNow <= 20 ? rpm / speed : null;
  const optNow = engaged ? { k: engaged.k, title: `Plage d’utilisation en ${gearName(engaged.gear)}` }
    : liveK ? { k: liveK, title: 'Plage d’utilisation, rapport du moment' } : null;
  const shiftNow = engaged ? shifts.find((s) => s.from === engaged.gear) || null : null;
  const lastGear = engaged && gears.length && engaged.gear === gears[gears.length - 1].gear;
  const tq = liveData?.drive?.torque_nm;
  const wheelTorque = hasNum(tq) && tq > 0 && totalNow ? tq * totalNow * ETA : null;
  const force = wheelTorque !== null ? wheelTorque / Rm : null;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title"><CircleDot size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Pneu, roue et vitesse optimale</div>
        {edited
          ? <span className="card-badge warn">Non enregistré</span>
          : saved.tire ? <span className="card-badge ok">Enregistré pour cette voiture</span> : null}
      </div>

      <div className="tire-form">
        <div>
          <label className="field-label">Référence du pneu (flanc)</label>
          <input className="field-control mono" value={tireText} onChange={edit(setTireText)} placeholder="205/55 R16 91V" maxLength={40}
            list="tire-sizes-perf" onKeyDown={(e) => e.key === 'Enter' && save()} />
          <datalist id="tire-sizes-perf">{TIRE_SIZES.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <div>
          <label className="field-label">
            {cvtBox ? 'Rapports simulés de la CVT, 1er → dernier' : `Rapports de boîte, 1re → ${two ? '7e' : '6e'}`} (facultatif){ratios?.length ? ` · ${ratios.length} rapport${ratios.length > 1 ? 's' : ''}` : ''}
          </label>
          <input className="field-control mono" value={ratiosText} onChange={edit(setRatiosText)}
            placeholder={cvtBox ? '2,50 1,95 1,60 1,33 1,12 0,96 0,83 0,72 0,63' : two ? '3,77 2,27 1,52 1,03 1,10 0,92 0,75' : '3,73 2,05 1,36 1,03 0,82 0,69'} />
        </div>
        <div>
          <label className="field-label">Marche arrière (facultatif)</label>
          <input className="field-control mono" inputMode="decimal" value={revText} onChange={edit(setRevText)} placeholder="3,99" />
        </div>
      </div>

      <div className="tire-form tire-form-2">
        <div>
          <label className="field-label">Type de boîte</label>
          <select className="field-control" value={ponts} onChange={edit(setPonts)}>
            <option value="1">{cvtBox ? 'CVT : 1 pont' : 'Manuelle : 1 pont'}</option>
            <option value="2">Automatique DCT : 2 ponts</option>
          </select>
        </div>
        <div>
          <label className="field-label">{two ? `Pont 1 : rapports 1 à ${split}` : 'Pont'}</label>
          <input className="field-control mono" inputMode="decimal" value={fdText} onChange={edit(setFdText)} placeholder={two ? '4,77' : '4,06'} />
        </div>
        {two && (
          <>
            <div>
              <label className="field-label">Pont 2 : rapports {split + 1} à {nG} et marche arrière</label>
              <input className="field-control mono" inputMode="decimal" value={fd2Text} onChange={edit(setFd2Text)} placeholder="3,44" />
            </div>
            <div>
              <label className="field-label">Pont 1 jusqu’au rapport</label>
              <select className="field-control" value={String(split)} onChange={edit(setSplitText)}>
                {Array.from({ length: nG - 1 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{gearName(n)}</option>)}
              </select>
            </div>
          </>
        )}
        <button className="action-btn" style={{ justifySelf: 'start' }} disabled={busy || !edited || errors.length > 0} onClick={save}>
          <Save size={15} /> Enregistrer
        </button>
      </div>
      {errors.map((e) => <div key={e} className="tire-error">{e}</div>)}
      {Boolean(ratios?.length) && (!fd || (two && !fd2)) && (
        <div className="tire-error">Ajoutez {two ? 'les deux ponts' : 'le rapport de pont'} pour utiliser ces rapports de boîte.</div>
      )}
      <div className="drive-dim" style={{ marginTop: 6 }}>
        La référence est écrite sur le flanc du pneu (aussi sur l’étiquette de la portière conducteur). Rapports de boîte et
        de pont : fiche technique constructeur ; sans eux, la démultiplication est déduite des rapports appris en roulant.
        Boîte à double embrayage 7 rapports : le pont 1 sert aux rapports 1 à 4, le pont 2 aux rapports 5 à 7 et à la marche
        arrière. Boîte manuelle 6 rapports : un seul pont.
        {cvtBox && ' Boîte CVT : saisissez ses rapports simulés (mode manuel, par exemple 9 pour une « CVT 9 vitesses ») et son pont : le site reconnaît alors le rapport simulé tenu ; entre deux, il affiche le rapport de la boîte du moment.'}
      </div>

      {!tire ? null : (
        <>
          <div className="tire-wheel">
            <WheelDrawing tire={tire} />
            <dl className="tire-coords">
              <dt>Pneu</dt><dd><strong className="mono">{tire.ref}</strong> · {tire.construction}</dd>
              <dt>Largeur</dt><dd>{mm(tire.widthMm)}</dd>
              <dt>Hauteur du flanc</dt><dd>{mm(tire.sidewallMm, 1)} (série {fmt(tire.aspect)} % de la largeur)</dd>
              <dt>Jante</dt><dd>{fmt(tire.rimIn, 1)}″ = {mm(tire.rimMm, 1)}</dd>
              <dt>Diamètre extérieur</dt><dd>{mm(tire.diameterMm, 1)}</dd>
              <dt>Rayon libre</dt><dd>{mm(tire.radiusMm, 1)}</dd>
              <dt>Rayon de roulement</dt><dd><strong>{mm(tire.rollingRadiusMm, 1)}</strong> (pneu chargé, en roulant)</dd>
              <dt>Circonférence de roulement</dt><dd>{mm(tire.circumferenceMm)} · {fmt(tire.revPerKm)} tours de roue par km</dd>
              <dt>Coordonnées (centre O)</dt>
              <dd>sommet (0 ; +{fmt(tire.radiusMm)}) · contact au sol (0 ; −{fmt(tire.rollingRadiusMm)}) · bord de jante (±{fmt(tire.rimMm / 2)} ; 0) mm</dd>
              {tire.loadIndex && <><dt>Indice de charge {tire.loadIndex}</dt><dd>{tire.loadKg ? `${fmt(tire.loadKg)} kg par pneu` : 'hors table'}</dd></>}
              {tire.speedKmh && <><dt>Vitesse maxi du pneu</dt><dd>{tire.speedOver ? 'plus de ' : ''}{fmt(tire.speedKmh)} km/h{tire.speedSymbol ? ` (symbole ${tire.speedSymbol})` : ''}</dd></>}
            </dl>
          </div>

          <div className="tire-rmode">
            <label className="field-label" htmlFor="tire-rmode">Rayon de roue pour les calculs (R roue)</label>
            <select id="tire-rmode" className="field-control" value={rMode} onChange={(e) => setRMode(e.target.value)}>
              <option value="roulement">Rayon de roulement : {mm(tire.rollingRadiusMm, 1)} (pneu chargé, plus juste)</option>
              <option value="libre">Rayon libre : {mm(tire.radiusMm, 1)} (jante ÷ 2 + flanc, comme dans le cours)</option>
            </select>
          </div>

          <div className="perf-live">
            <div className="perf-live-tile">
              <div className="perf-live-label">Rotation de la roue</div>
              <div className="perf-live-value">{fmt(wheelRpm)} <small>tr/min</small></div>
              <div className="perf-live-sub">{hasNum(wheelRpm) ? `${fmt((wheelRpm * 2 * Math.PI) / 60, 1)} rad/s à ${fmt(speed)} km/h` : 'vitesse non lue'}</div>
            </div>
            <div className="perf-live-tile">
              <div className="perf-live-label">Démultiplication engagée</div>
              <div className="perf-live-value">{fmt(totalNow, 2)}</div>
              <div className="perf-live-sub">{totalNow ? `régime ÷ tours de roue${reversing ? ' · marche arrière' : engaged ? ` · ${gearName(engaged.gear)}` : ''}` : 'en roulant, embrayé'}</div>
            </div>
            <div className="perf-live-tile">
              <div className="perf-live-label">Effort à la roue</div>
              <div className="perf-live-value">{fmt(force)} <small>N</small></div>
              <div className="perf-live-sub">
                {wheelTorque !== null
                  ? `couple aux roues ${fmt(wheelTorque)} N·m (rendement ${fmt(ETA * 100)} % supposé)`
                  : hasNum(tq) ? 'en roulant, en accélération' : 'couple moteur non lu (PID 62 / 63)'}
              </div>
            </div>
            <div className="perf-live-tile">
              <div className="perf-live-label">{optNow ? optNow.title : 'Plage d’utilisation'}</div>
              <div className="perf-live-value">{optNow ? <>{fmt(zone.lo / optNow.k)}–{fmt(zone.hi / optNow.k)} <small>km/h</small></> : '—'}</div>
              <div className="perf-live-sub">
                {!optNow
                  ? 'en roulant, embrayé'
                  : speed < zone.lo / optNow.k ? '▼ régime trop bas : rétrogradez' : speed > zone.hi / optNow.k ? '▲ régime trop haut : passez le rapport suivant' : '✓ dans la plage'}
                {optNow && ` · moteur ${fmt(zone.lo)}–${fmt(zone.hi)} tr/min`}
              </div>
            </div>
            <div className="perf-live-tile">
              <div className="perf-live-label">
                {shiftNow ? `Passage optimal ${gearName(shiftNow.from)} → ${gearName(shiftNow.to)}` : 'Passage optimal'}
              </div>
              <div className="perf-live-value">{shiftNow ? <>{fmt(shiftNow.v)} <small>km/h</small></> : '—'}</div>
              <div className="perf-live-sub">
                {shiftNow
                  ? <>V optimale, à N = {fmt(shiftNow.n)} tr/min · {speed >= shiftNow.v ? `▲ passez la ${gearName(shiftNow.to)}` : `restez en ${gearName(shiftNow.from)}`}</>
                  : lastGear ? 'dernier rapport' : !nCmax ? 'régime de couple maxi à renseigner' : 'rapport engagé reconnu, en roulant'}
              </div>
            </div>
          </div>

          {gears.length ? (
            <>
              <TireSpeedChart gears={gears} zone={zone} R={R} tire={tire} circ={C} source={source} engaged={engaged}
                speed={speedOk ? speed : null} rpm={hasNum(liveData?.rpm) ? rpm : null} two={two && source === 'constructeur'}
                split={split} reverse={reverse} reversing={reversing} compare={compare} shifts={shifts} nCmax={nCmax} />
              <ShiftFormulas shifts={shifts} Rm={Rm} rMode={rMode} nCmax={nCmax} nCmaxText={nCmaxText}
                setNCmaxText={setNCmaxText} nCmaxDefault={nCmaxDefault} R={R} engaged={engaged} source={source} />
            </>
          ) : (
            <div className="drive-dim" style={{ marginTop: 8 }}>
              {profile?.noGears && !makerOk
                ? 'Courbe de vitesse : cette voiture n’a pas de rapports à apprendre ; saisissez son rapport de réduction (rapports : 1, pont : réduction).'
                : 'En roulant, la plage d’utilisation du rapport du moment s’affiche ci-dessus (régime ÷ vitesse et rayon du pneu). Pour la courbe de chaque rapport et les V et N optimales de passage : saisissez les rapports de boîte et de pont (fiche technique), ou roulez quelques secondes à allure stable dans chaque rapport pour que la boîte soit apprise.'}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── Courbe : vitesse selon le régime dans chaque rapport ──────────────────────
function TireSpeedChart({ gears, zone, R, tire, circ, source, engaged, speed, rpm, two, split, reverse, reversing, compare, shifts, nCmax }) {
  const kMin = Math.min(...gears.map((g) => g.k));
  const yMax = niceMax(Math.min(R / kMin, 300));
  const limit = tire.speedKmh && !tire.speedOver && tire.speedKmh < yMax ? tire.speedKmh : null;

  // Passage optimal : on monte dans le rapport i jusqu'à N optimale (V optimale), puis le régime
  // retombe au couple maxi dans le rapport i+1, à la même vitesse
  const path = [];
  if (shifts.length) {
    path.push({ x: nCmax, y: nCmax / gears[0].k });
    shifts.forEach((s) => { path.push({ x: s.n, y: s.v }); path.push({ x: nCmax, y: s.v }); });
  }

  const series = [
    { id: 'legend-gear', label: 'Rapport engagé', color: CHART_COLORS.blue, points: [] },
    { id: 'legend-other', label: source === 'appris' ? 'Autres rapports (pointillés : pas encore vus)' : 'Autres rapports', color: CHART_COLORS.ink2, points: [] },
    { id: 'legend-opt', label: `Plage d’utilisation (${zone.spec ? 'couple maxi → puissance maxi' : 'plage économique'})`, color: CHART_COLORS.green, points: [] },
    ...gears.map((g) => {
      const cur = engaged?.gear === g.gear;
      const xEnd = Math.min(R, yMax * g.k);
      return {
        id: `t${g.gear}`,
        label: '',
        legend: false,
        color: cur ? CHART_COLORS.blue : CHART_COLORS.ink2,
        width: cur ? 2.5 : 1.25,
        dash: g.learned ? '' : '5 4',
        points: [{ x: 0, y: 0 }, { x: xEnd, y: xEnd / g.k }],
        endLabel: { text: gearName(g.gear), at: { x: xEnd, y: xEnd / g.k } }
      };
    }),
    ...gears.map((g) => ({
      id: `o${g.gear}`,
      label: '',
      legend: false,
      color: CHART_COLORS.green,
      width: 3,
      points: [{ x: zone.lo, y: zone.lo / g.k }, { x: zone.hi, y: zone.hi / g.k }]
    }))
  ];
  if (path.length) {
    series.push({ id: 'shift', label: `Passage optimal (V et N optimales, couple maxi à ${fmt(nCmax)} tr/min)`, color: CHART_COLORS.orange, width: 2.25, dots: true, dotRadius: 3, points: path });
  }

  return (
    <>
      <div className="perf-chart-title" style={{ marginTop: 12 }}>Vitesse selon le régime, calculée avec le pneu</div>
      <div className="perf-formula">
        Vitesse (km/h) = régime × {fmt(circ / 1000, 3)} m (2 × π × R roue) × 60 ÷ (1 000 × démultiplication) · démultiplication
        {source !== 'constructeur'
          ? ' déduite des rapports appris en roulant'
          : two
            ? ` = rapport de boîte × pont 1 (rapports 1 à ${split}) ou pont 2 (rapports ${split + 1} à ${gears.length} et marche arrière)`
            : ' = rapport de boîte × pont (saisis)'}
      </div>
      <XYChart
        ariaLabel="Vitesse selon le régime dans chaque rapport, avec le pneu"
        height={320}
        xDomain={[0, R]}
        yDomain={[0, yMax]}
        xTicks={ticks(0, R, 1000)}
        yTicks={ticks(0, yMax, niceStep(yMax, 6))}
        xFormat={(v) => fmt(v)}
        yFormat={(v) => fmt(v)}
        xLabel="régime moteur (tr/min)"
        yLabel="vitesse (km/h)"
        xStep={100}
        series={series}
        xBands={[{ from: zone.lo, to: zone.hi, color: ECO_BAND_FILL, label: `Plage d’utilisation ${fmt(zone.lo)}–${fmt(zone.hi)} tr/min` }]}
        yBands={limit ? [{ from: limit, to: yMax, color: LIMIT_FILL, border: LIMIT_BORDER, label: `Au-delà de la vitesse maxi du pneu (${fmt(limit)} km/h)` }] : []}
        markers={hasNum(speed) && hasNum(rpm) && speed > 0 && rpm > 0 ? [{ x: rpm, y: speed, color: CHART_COLORS.blue, label: 'maintenant' }] : []}
        tooltip={(x) => {
          const inZone = x >= zone.lo && x <= zone.hi;
          return {
            title: `${fmt(Math.round(x / 50) * 50)} tr/min moteur${inZone ? ' · plage d’utilisation' : ''}`,
            rows: gears.map((g) => ({
              label: `${gearName(g.gear)}${engaged?.gear === g.gear ? ' (engagé)' : ''}`,
              value: `${fmt(x / g.k)} km/h · roue ${fmt(x / g.total)} tr/min`,
              color: engaged?.gear === g.gear ? CHART_COLORS.blue : inZone ? CHART_COLORS.green : CHART_COLORS.ink2,
              dash: g.learned ? '' : '5 4'
            }))
          };
        }}
      />

      <table className="perf-table">
        <thead>
          <tr>
            <th>Rapport</th>
            <th>Démultiplication {source === 'constructeur' ? (two ? '(boîte × pont 1 ou 2)' : '(boîte × pont)') : '(déduite)'}</th>
            <th>Plage d’utilisation ({fmt(zone.lo)} → {fmt(zone.hi)} tr/min)</th>
            <th>Vitesse au régime maxi ({fmt(R)} tr/min)</th>
            {compare && <th>Écart vitesse OBD</th>}
          </tr>
        </thead>
        <tbody>
          {gears.map((g) => {
            const vmax = R / g.k;
            const over = tire.speedKmh && !tire.speedOver && vmax > tire.speedKmh;
            const gap = g.kMeas ? (g.k / g.kMeas - 1) * 100 : null;
            return (
              <tr key={g.gear} className={engaged?.gear === g.gear ? 'cur' : ''}>
                <td><strong>{gearName(g.gear)}</strong>{!g.learned && <span className="drive-dim" title="Rapport pas encore vu sur cette voiture : estimé"> ≈</span>}</td>
                <td>{source === 'constructeur' ? `${ratioText(g.box)} × ${ratioText(g.fdv)}${two ? ` (pont ${g.pont})` : ''} = ${fmt(g.total, 2)}` : fmt(g.total, 2)}</td>
                <td><strong>{fmt(zone.lo / g.k)} → {fmt(zone.hi / g.k)} km/h</strong></td>
                <td>{fmt(vmax)} km/h{over ? ` ⚠ au-delà du pneu (${fmt(tire.speedKmh)} km/h)` : ''}</td>
                {compare && <td>{hasNum(gap) ? `${gap > 0 ? '+' : ''}${fmt(gap, 1)} %` : '—'}</td>}
              </tr>
            );
          })}
          {reverse && (
            <tr className={reversing ? 'cur' : ''}>
              <td><strong>Marche arrière</strong></td>
              <td>{`${ratioText(reverse.box)} × ${ratioText(reverse.fdv)}${two ? ' (pont 2)' : ''} = ${fmt(reverse.total, 2)}`}</td>
              <td className="drive-dim">sans objet</td>
              <td>{fmt(2000 / reverse.k)} km/h à 2 000 tr/min</td>
              {compare && <td>—</td>}
            </tr>
          )}
        </tbody>
      </table>
      <div className="drive-dim" style={{ marginTop: 6 }}>
        {zone.spec
          ? 'Plage d’utilisation : moteur entre le régime de couple maxi (économique, bonnes reprises) et celui de puissance maxi (performances). '
          : 'Plage d’utilisation : moteur dans la plage économique ; renseignez le couple et la puissance maxi (onglet Véhicule) pour la zone couple maxi → puissance maxi. '}
        {compare && 'Écart vitesse OBD : vitesse lue par la voiture comparée à celle calculée avec ce pneu et ces rapports. Quelques % : usure, pression, arrondi. Plus de 5 % : pneu d’une autre taille que celui d’origine, ou rapports saisis à vérifier.'}
      </div>
    </>
  );
}

// ─── Passage optimal des rapports : formules du cours ──────────────────────────
function ShiftFormulas({ shifts, Rm, rMode, nCmax, nCmaxText, setNCmaxText, nCmaxDefault, R, engaged, source }) {
  const t4 = (x) => fmt(x, 4);
  const r = fmt(Rm, 4);
  return (
    <>
      <div className="perf-chart-title" style={{ marginTop: 16 }}>Passage optimal des rapports : V et N optimales</div>
      <div className="formula-box">
        <div>V<sub>optimale i→i+1</sub> = 2 × π × R<sub>roue</sub> × t<sub>i+1</sub> × N<sub>couple maxi</sub> × 60 ÷ 1 000</div>
        <div>N<sub>optimale i→i+1</sub> = V<sub>optimale i→i+1</sub> × 1 000 ÷ (2 × π × R<sub>roue</sub> × t<sub>i</sub> × 60)</div>
        <div className="drive-dim">
          t<sub>i</sub> = 1 ÷ (rapport de boîte × pont) = tours de roue pour un tour moteur dans le rapport i · R<sub>roue</sub> = {r} m
          ({rMode === 'libre' ? 'rayon libre' : 'rayon de roulement'}) · V en km/h, N en tr/min
        </div>
      </div>
      <div className="shift-param">
        <label className="field-label" htmlFor="ncmax">N couple maxi (tr/min)</label>
        <input id="ncmax" className="field-control mono" inputMode="numeric" value={nCmaxText} onChange={(e) => setNCmaxText(e.target.value)}
          placeholder="1750" style={{ maxWidth: 130 }} />
        <span className="drive-dim">
          {nCmaxDefault ? `fiche du véhicule : ${fmt(nCmaxDefault)} tr/min (début de la plage de couple maxi)` : 'régime du couple maxi : onglet Véhicule, ou saisi ici'}
        </span>
      </div>
      {!nCmax ? (
        <div className="drive-dim">Saisissez le régime de couple maxi pour calculer la V et la N optimales de chaque passage.</div>
      ) : (
        <table className="perf-table">
          <thead>
            <tr><th>Passage</th><th>t<sub>i</sub></th><th>t<sub>i+1</sub></th><th>V optimale</th><th>N optimale (dans le rapport i)</th></tr>
          </thead>
          <tbody>
            {shifts.map((s) => (
              <tr key={s.from} className={engaged?.gear === s.from ? 'cur' : ''}>
                <td><strong>{gearName(s.from)} → {gearName(s.to)}</strong>{!s.learned && <span className="drive-dim" title="Rapport pas encore vu sur cette voiture : estimé"> ≈</span>}</td>
                <td className="mono">{t4(s.tI)}</td>
                <td className="mono">{t4(s.tN)}</td>
                <td>
                  <strong>{fmt(s.v, 1)} km/h</strong>
                  <div className="formula-calc">2 × π × {r} × {t4(s.tN)} × {fmt(nCmax)} × 60 ÷ 1 000</div>
                </td>
                <td>
                  <strong>{fmt(s.n)} tr/min</strong>{s.n > R ? ' ⚠ au-delà du régime maxi' : ''}
                  <div className="formula-calc">{fmt(s.v, 1)} × 1 000 ÷ (2 × π × {r} × {t4(s.tI)} × 60)</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="drive-dim" style={{ marginTop: 6 }}>
        Passer du rapport i au rapport i+1 à la V optimale, moteur à la N optimale : après le passage, le régime retombe au couple
        maxi{nCmax ? ` (${fmt(nCmax)} tr/min)` : ''} et la voiture garde sa meilleure reprise. En orange sur la courbe ci-dessus.
        {source === 'appris' ? ' Démultiplications déduites des rapports appris en roulant (≈ : rapport pas encore vu).' : ''}
      </div>
    </>
  );
}

// ─── Dessin de la roue, à l'échelle ────────────────────────────────────────────
function WheelDrawing({ tire }) {
  const cx = 104, cy = 104, R0 = 88;
  const s = R0 / tire.radiusMm;
  const rRim = (tire.rimMm / 2) * s;
  const rRoll = tire.rollingRadiusMm * s;
  const ground = cy + rRoll;
  const secW = tire.widthMm * s, secX = 262 - secW / 2;
  const top = cy - R0, rimTop = cy - rRim;
  return (
    <svg viewBox="0 0 320 214" className="tire-svg" role="img"
      aria-label={`Roue ${tire.ref} : diamètre ${fmt(tire.diameterMm)} mm, jante ${fmt(tire.rimMm)} mm, rayon de roulement ${fmt(tire.rollingRadiusMm)} mm`}>
      {/* Vue de côté */}
      <line x1="4" x2="216" y1={ground} y2={ground} stroke="var(--text3)" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r={R0} fill="var(--bg3)" stroke="var(--text2)" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r={rRim} fill="var(--bg2)" stroke="var(--text3)" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r={rRim * 0.32} fill="none" stroke="var(--text3)" />
      <circle cx={cx} cy={cy} r="3" fill="var(--text)" />
      <text x={cx - 6} y={cy - 6} textAnchor="end" className="chart-end-label">O</text>
      {/* Rayon libre (haut) et rayon de roulement (bas) */}
      <line x1={cx} x2={cx} y1={cy} y2={top} stroke={CHART_COLORS.blue} strokeWidth="1.5" />
      <text x={cx + 6} y={cy - R0 * 0.62} className="tire-dim">r libre {fmt(tire.radiusMm)}</text>
      <line x1={cx} x2={cx} y1={cy} y2={ground} stroke={CHART_COLORS.green} strokeWidth="1.5" />
      <text x={cx + 6} y={cy + rRoll * 0.55} className="tire-dim">r roulement {fmt(tire.rollingRadiusMm)}</text>
      <circle cx={cx} cy={ground} r="3" fill={CHART_COLORS.green} />
      {/* Diamètre de jante */}
      <line x1={cx - rRim} x2={cx} y1={cy} y2={cy} stroke="var(--text2)" strokeDasharray="3 3" />
      <text x={cx - rRim + 4} y={cy + 14} className="tire-dim">Ø jante {fmt(tire.rimMm)}</text>
      <text x="4" y="208" className="tire-dim">Ø {fmt(tire.diameterMm)} mm · contact au sol (0 ; −{fmt(tire.rollingRadiusMm)})</text>

      {/* Coupe : largeur et hauteur du flanc */}
      <rect x={secX} y={top} width={secW} height={rimTop - top} rx="8" fill="var(--bg3)" stroke="var(--text2)" strokeWidth="1.5" />
      <line x1={secX - 6} x2={secX + secW + 6} y1={rimTop} y2={rimTop} stroke="var(--text3)" strokeWidth="2" />
      <text x={262} y={rimTop + 16} textAnchor="middle" className="tire-dim">{fmt(tire.widthMm)} mm</text>
      <text x={secX + secW + 4} y={(top + rimTop) / 2 + 4} className="tire-dim">{fmt(tire.sidewallMm)}</text>
      <text x={262} y={rimTop + 30} textAnchor="middle" className="tire-dim">coupe</text>
    </svg>
  );
}
