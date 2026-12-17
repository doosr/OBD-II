import React, { useEffect, useState } from 'react';
import { Cog, RotateCcw, TrendingUp } from 'lucide-react';
import { apiFetch } from '../api';
import { fmtNum, hasNum } from '../lib/pids';

// Rapport engagé, rapport optimal, régime, couple et puissance (obd-backend/drive_profile.js).
//  - Rapport engagé : lu dans la voiture (PID A4) si elle le donne, sinon calculé
//    régime ÷ vitesse, propre à chaque rapport, appris pour chaque voiture en roulant.
//  - Couple / puissance maintenant : PID 62 × PID 63 (calculateur moteur), si la voiture les donne.
//  - Puissance / couple maxi : fiche constructeur (onglet Véhicule), décodage VIN, pics mesurés.
const KW_PER_CH = 0.7355;

export function gearName(g) {
  return g === 1 ? '1re' : `${g}e`;
}

const fmtInt = (x) => (hasNum(x) ? Math.round(Number(x)).toLocaleString('fr-FR') : '—');
const fmtRpm = (r) => String(r || '').split('-').map((x) => fmtInt(x)).join('–');
const ch = (kw) => Math.round(Number(kw) / KW_PER_CH);

const STATE_TEXT = {
  reverse: ['R', 'Marche arrière'],
  neutral: ['N', 'Point mort ou embrayage enfoncé'],
  slipping: ['—', 'Changement de rapport / embrayage'],
  stopped: ['—', 'À l’arrêt'],
  learning: ['?', 'Apprentissage de la boîte en cours'],
  single: ['D', 'Électrique : un seul rapport'],
  cvt: ['D', 'Boîte à variation continue (CVT) : pas de rapports'],
  unknown: ['—', 'Régime ou vitesse non lus']
};

export default function DriveCard({ liveData, notify, onOpenPerformance }) {
  const [profile, setProfile] = useState(null);
  const d = liveData?.drive || null;
  const automatic = liveData?.gearbox === 'auto' || liveData?.gearbox === 'cvt';
  const carKey = [liveData?.make, liveData?.model, liveData?.year, liveData?.vin].join('|');
  const learned = d?.gears_learned || 0;

  // Caractéristiques et apprentissage : relus quand la voiture change ou qu'un rapport est appris
  useEffect(() => {
    let alive = true;
    apiFetch('/api/obd/drive')
      .then((json) => alive && setProfile(json.data || null))
      .catch(() => {});
    return () => { alive = false; };
  }, [carKey, learned]);

  async function relearn(all) {
    const what = all
      ? 'Oublier les rapports appris ET les pics de couple / puissance mesurés pour cette voiture ?'
      : 'Oublier les rapports appris pour cette voiture et les réapprendre ?';
    if (!window.confirm(what)) return;
    try {
      const json = await apiFetch('/api/obd/drive/reset', { method: 'POST', body: JSON.stringify({ all }) });
      setProfile(json.data || null);
      notify?.(json.reset ? 'Apprentissage remis à zéro ✓' : 'Rien à remettre à zéro pour cette voiture', 'ok');
    } catch (e) {
      notify?.(e.message || 'Remise à zéro impossible', 'error');
    }
  }

  const state = d?.gear_state || (liveData ? 'unknown' : '');
  const inGear = state === 'gear' && d?.gear;
  let [bigText, stateText] = inGear ? [gearName(d.gear), ''] : (STATE_TEXT[state] || ['—', 'En attente du boîtier']);
  // CVT entre deux rapports simulés (ou sans rapports simulés) : rapport de la boîte du moment
  const cvtNow = state === 'cvt' && hasNum(d?.cvt_k);
  if (cvtNow) {
    bigText = hasNum(d.cvt_ratio) ? fmtNum(d.cvt_ratio, 2) : 'CVT';
    stateText = hasNum(d.cvt_ratio) ? 'Variation continue (CVT) : rapport de la boîte maintenant' : 'Variation continue (CVT)';
  }

  const reversing = state === 'reverse';
  let source = '';
  if (cvtNow) {
    source = `régime ÷ vitesse : ${fmtNum(d.cvt_k, 1)} tr/min par km/h`
      + (hasNum(d.cvt_ratio) ? '' : ' · saisissez le pont et le pneu pour le rapport de boîte');
  } else if (inGear && d.gear_source === 'cvt_step') {
    source = `rapport simulé de la CVT (≈ rapport saisi)${hasNum(d.cvt_ratio) ? ` · rapport de boîte ${fmtNum(d.cvt_ratio, 2)}` : ''}`;
  } else if (reversing) {
    source = d.gear_source === 'signal'
      ? 'lu dans la voiture (calculateur)'
      : 'estimé régime ÷ vitesse (≈) : plus proche de la marche arrière que de la 1re';
  } else if (inGear && d.gear_source === 'obd') source = 'lu dans la voiture (PID A4)';
  else if (inGear) {
    source = d.gear_from_entry
      ? 'calculé régime ÷ vitesse · d’après les rapports de boîte saisis, pas encore vu en roulant (≈)'
      : d.gear_estimated
        ? 'calculé régime ÷ vitesse · rapport pas encore appris (≈)'
        : d.gear_confidence === 'exact'
          ? 'calculé régime ÷ vitesse · exact (tous les rapports appris)'
          : d.gears_basis === 'entry'
            ? `calculé régime ÷ vitesse · vu en roulant, numéro d’après les rapports saisis (${d.gears_learned}/${d.gears_total} rapports vus)`
            : `calculé régime ÷ vitesse · probable (${d.gears_learned}/${d.gears_total} rapports appris)`;
  }

  const band = d?.band || profile?.band;
  const specs = profile?.specs || {};
  const peak = profile?.peak;
  const cat = profile?.catalogPower;
  const table = profile?.table;
  const noGears = d?.gear_state === 'single' || d?.gear_state === 'cvt' || profile?.noGears;
  const showOptimal = !automatic && !noGears && d?.optimal_gear;

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Cog size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Rapport engagé & performances
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {onOpenPerformance && (
            <button className="topbar-btn" onClick={onOpenPerformance} title="Quel rapport à quelle vitesse, diagramme des vitesses, courbe du moteur">
              <TrendingUp size={13} /> Courbes & diagramme
            </button>
          )}
          {table?.learned > 0 && (
            <button className="topbar-btn" onClick={() => relearn(false)} title="Oublier les rapports appris pour cette voiture">
              <RotateCcw size={13} /> Réapprendre la boîte
            </button>
          )}
        </div>
      </div>

      <div className="drive-grid">
        <div className="drive-gear">
          <div className="drive-gear-value" style={{ color: reversing ? 'var(--orange)' : inGear ? 'var(--cyan)' : 'var(--text3)' }}>{bigText}</div>
          <div className="drive-gear-label">{inGear ? 'Rapport engagé' : stateText}</div>
          {source && <div className="drive-gear-src">{source}</div>}
        </div>

        <div className="stat-card">
          <div className="stat-label">Rapport optimal</div>
          {showOptimal ? (
            <>
              <div className="stat-value" style={{ fontSize: '1.3rem', color: d.optimal_gear === d.gear ? 'var(--green)' : 'var(--orange)' }}>
                {gearName(d.optimal_gear)} <small style={{ fontSize: '0.6em' }}>→ {fmtInt(d.optimal_rpm)} tr/min</small>
              </div>
              <div className="stat-sub">
                {inGear && d.optimal_gear > d.gear && `Montez en ${gearName(d.optimal_gear)}`}
                {inGear && d.optimal_gear < d.gear && `Rétrogradez en ${gearName(d.optimal_gear)}`}
                {inGear && d.optimal_gear === d.gear && '✓ Bon rapport'}
              </div>
            </>
          ) : (
            <div className="stat-sub" style={{ marginTop: 6 }}>
              {automatic ? 'Boîte automatique : elle choisit le rapport' : noGears ? 'Sans objet' : 'Disponible une fois la boîte apprise, en roulant'}
            </div>
          )}
        </div>

        <div className="stat-card">
          <div className="stat-label">Régime</div>
          <div className="stat-value" style={{ fontSize: '1.3rem' }}>
            {fmtInt(liveData?.rpm)} <small style={{ fontSize: '0.6em' }}>tr/min</small>
          </div>
          <div className="stat-sub">
            {fmtNum(liveData?.speed)} km/h{band ? ` · plage éco ${fmtInt(band.lo)}–${fmtInt(band.hi)} tr/min` : ''}
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-label">Couple / puissance maintenant</div>
          {hasNum(d?.torque_nm) ? (
            <>
              <div className="stat-value" style={{ fontSize: '1.3rem' }}>
                {fmtInt(d.torque_nm)} <small style={{ fontSize: '0.6em' }}>N·m</small>
              </div>
              <div className="stat-sub">
                {hasNum(d.power_kw) ? `${fmtNum(d.power_kw, 1)} kW (${ch(d.power_kw)} ch)` : '—'} · {fmtNum(d.torque_pct)} % du couple de référence
              </div>
            </>
          ) : (
            <div className="stat-sub" style={{ marginTop: 6 }}>
              {hasNum(d?.torque_pct) ? `${fmtNum(d.torque_pct)} % (couple de référence non lu)` : 'Non donné par cette voiture (PID 62 / 63)'}
            </div>
          )}
        </div>
      </div>

      {showOptimal && d.rpm_by_gear?.length > 0 && (
        <div className="drive-rows">
          <span style={{ color: 'var(--text3)' }}>À {fmtNum(liveData?.speed)} km/h :</span>
          {d.rpm_by_gear.map((r) => (
            <span
              key={r.gear}
              className={`drive-row${r.gear === d.optimal_gear ? ' opt' : ''}${inGear && r.gear === d.gear ? ' cur' : ''}`}
              title={r.learned ? 'Rapport appris sur cette voiture' : 'Rapport pas encore appris : estimé'}
            >
              {gearName(r.gear)} {r.learned ? '' : '≈'}{fmtInt(r.rpm)}
            </span>
          ))}
        </div>
      )}

      <div className="drive-specs">
        <div className="drive-specs-title">Caractéristiques de la voiture</div>
        <div>
          <strong>Puissance maxi :</strong>{' '}
          {specs.powerKw
            ? <>{fmtNum(specs.powerKw, 0)} kW ({ch(specs.powerKw)} ch){specs.powerRpm ? ` à ${fmtRpm(specs.powerRpm)} tr/min` : ''}</>
            : cat
              ? <>{cat.min === cat.max ? `${cat.min} ch` : `${cat.min}–${cat.max} ch selon version`} <span className="drive-dim">(catalogue)</span></>
              : <span className="drive-dim">non renseignée</span>}
        </div>
        <div>
          <strong>Couple maxi :</strong>{' '}
          {specs.torqueNm
            ? <>{fmtInt(specs.torqueNm)} N·m{specs.torqueRpm ? ` à ${fmtRpm(specs.torqueRpm)} tr/min` : ''}</>
            : profile?.refTorqueNm
              ? <>{fmtInt(profile.refTorqueNm)} N·m <span className="drive-dim">(couple de référence lu dans le calculateur, PID 63 — en général le couple maxi)</span></>
              : <span className="drive-dim">non renseigné</span>}
        </div>
        {specs.torqueNm > 0 && profile?.refTorqueNm > 0 && (
          <div className="drive-dim">Couple de référence du calculateur (PID 63) : {fmtInt(profile.refTorqueNm)} N·m</div>
        )}
        {peak && (
          <div>
            <strong>Pics mesurés :</strong>{' '}
            {hasNum(peak.torqueNm) && <>{fmtInt(peak.torqueNm)} N·m à {fmtInt(peak.torqueRpm)} tr/min</>}
            {hasNum(peak.powerKw) && <> · {fmtNum(peak.powerKw, 1)} kW ({ch(peak.powerKw)} ch) à {fmtInt(peak.powerRpm)} tr/min</>}
            {specs.powerKw > 0 && hasNum(peak.powerKw) && (
              <span className="drive-dim"> · {Math.round((peak.powerKw / specs.powerKw) * 100)} % de la puissance constructeur</span>
            )}
            <button className="link-btn" onClick={() => relearn(true)} title="Oublier les pics mesurés et les rapports appris">
              remettre à zéro
            </button>
          </div>
        )}
        {!specs.powerKw && !specs.torqueNm && (
          <div className="drive-dim">
            Renseignez puissance et couple maxi dans l’onglet Véhicule (fiche constructeur ; carte grise : P.2 = puissance en kW, P.4 = régime).
          </div>
        )}
        <div className="drive-dim" style={{ marginTop: 4 }}>
          Pics mesurés = valeurs calculées par le moteur (PID 62 × 63) pendant les essais : une accélération franche, pied au
          plancher, est nécessaire pour approcher le maxi.
        </div>
      </div>

      {!noGears && table && table.confidence !== 'exact' && !(d?.gear_source === 'obd') && (
        <div className="drive-dim" style={{ marginTop: 8 }}>
          Apprentissage de la boîte : {table.learned} rapport(s) reconnu(s){table.gearsKnown ? ` sur ${table.total}` : ''}. Roulez quelques
          secondes à allure stable dans chaque rapport (1re comprise), embrayage relâché.
          {table.basis === 'entry' && ' En attendant, les rapports pas encore vus sont calculés avec les rapports de boîte, le pont et le pneu saisis.'}
          {table.basis !== 'entry' && !table.entryMismatch && ' Saisissez le pneu, les rapports de boîte et le pont (carte « Pneu, roue et vitesse optimale ») : chaque rapport est alors reconnu dès le départ.'}
          {!table.gearsKnown && ' Renseignez le nombre de rapports (onglet Véhicule) pour un résultat exact.'}
        </div>
      )}
      {profile?.noGears === 'cvt' && (
        <div className="drive-dim" style={{ marginTop: 8 }}>
          Boîte CVT : rien à apprendre en roulant, le rapport varie sans cesse.
          {profile.cvtSteps
            ? ` ${profile.cvtSteps.length} rapports simulés saisis : reconnus quand la boîte en tient un (mode manuel, ou passages imités en accélération).`
            : profile.gears
              ? ` Pour reconnaître ses ${profile.gears} rapports simulés, saisissez leurs rapports, le pont et le pneu (carte « Pneu, roue et vitesse optimale », page Moteur & Boîte).`
              : ''}
        </div>
      )}
      {!noGears && table?.gearsConflict && (
        <div className="drive-dim" style={{ marginTop: 6, color: 'var(--orange)' }}>
          Onglet Véhicule : {table.gearsSetting} rapports, mais {table.total} rapports de boîte saisis. Le site utilise les
          {' '}{table.total} rapports saisis : corrigez le nombre de rapports dans l’onglet Véhicule.
        </div>
      )}
      {!noGears && table?.entryMismatch && (
        <div className="drive-dim" style={{ marginTop: 6, color: 'var(--orange)' }}>
          Les valeurs vues en roulant ne collent pas aux rapports calculés avec le pneu, le pont et les rapports saisis :
          vérifiez-les (carte « Pneu, roue et vitesse optimale »). En attendant, les rapports sont numérotés d’après
          l’étagement saisi seul.
        </div>
      )}
    </div>
  );
}
