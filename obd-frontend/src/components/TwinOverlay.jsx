import React, { useEffect, useRef, useState } from 'react';
import {
  BatteryCharging, Boxes, Car, CircleCheck, Cog, Disc, Flame, LocateFixed, Maximize2, Minimize2, Network, OctagonAlert, RotateCw,
  ScanLine, ShieldCheck, Thermometer, TriangleAlert, Wind
} from 'lucide-react';
import { fmtNum, hasNum } from '../lib/pids';
import { gearDisplay, gearName } from '../lib/twin';

// Habillage du jumeau numérique : combiné (régime + rapport), commandes de vue, légende,
// sélecteur de rapports, bandeau de changement de rapport, état des systèmes.

const RPM_MAX = 7000;

// Compte-tours : arc de 270°, rapport au centre. Remplissage : cyan, orange au-delà de
// 4 500 tr/min, rouge au-delà de 6 000 ; la piste est le même cyan, très atténué.
export function RpmMeter({ rpm, gear, size = 112 }) {
  const r = size / 2 - 8;
  const c = size / 2;
  const arc = (from, to) => {
    const a0 = ((135 + 270 * from) * Math.PI) / 180;
    const a1 = ((135 + 270 * to) * Math.PI) / 180;
    const large = (to - from) * 270 > 180 ? 1 : 0;
    return `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`;
  };
  const f = hasNum(rpm) ? Math.min(1, Math.max(0, rpm / RPM_MAX)) : 0;
  const color = rpm > 6000 ? 'var(--red)' : rpm > 4500 ? 'var(--orange)' : 'var(--cyan)';
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={`Régime ${hasNum(rpm) ? Math.round(rpm) : 'non lu'} tr/min, rapport ${gear}`}>
      <path d={arc(0, 1)} fill="none" stroke="rgba(0,229,255,0.16)" strokeWidth="6" strokeLinecap="round" />
      {f > 0.004 && <path d={arc(0, f)} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 4px rgba(0,229,255,0.5))' }} />}
      <text x={c} y={c + size * 0.06} textAnchor="middle" className="twin-meter-gear" style={{ fontSize: size * (String(gear).length > 3 ? 0.17 : 0.27) }}>{gear}</text>
      <text x={c} y={c + size * 0.3} textAnchor="middle" className="twin-meter-rpm" style={{ fontSize: size * 0.12 }}>
        {hasNum(rpm) ? Math.round(rpm).toLocaleString('fr-FR') : '—'}
      </text>
      {size >= 100 && (
        <text x={c} y={c + size * 0.41} textAnchor="middle" className="twin-meter-sub" style={{ fontSize: size * 0.075 }}>tr/min</text>
      )}
    </svg>
  );
}

export function TwinHud({ liveData, compact }) {
  const gd = gearDisplay(liveData);
  return (
    <div className={`twin-hud${compact ? ' compact' : ''}`}>
      <RpmMeter rpm={liveData?.rpm} gear={gd.big} size={compact ? 78 : 118} />
      <div className="twin-hud-stats">
        <div className="twin-hud-speed">{fmtNum(liveData?.speed)}<span>km/h</span></div>
        {!compact && (
          <>
            <div className="twin-hud-line"><Thermometer size={12} /> {hasNum(liveData?.temp) ? `${fmtNum(liveData.temp)} °C` : '—'}</div>
            <div className="twin-hud-line"><BatteryCharging size={12} /> {hasNum(liveData?.volt) ? `${fmtNum(liveData.volt, 1)} V` : '—'}</div>
          </>
        )}
      </div>
    </div>
  );
}

const MODES = [
  { id: 'xray', label: 'Rayons X', icon: ScanLine },
  { id: 'solid', label: 'Carrosserie', icon: Car },
  { id: 'parts', label: 'Pièces', icon: Boxes }
];
const VIEWS = [['iso', '3/4'], ['side', 'Côté'], ['top', 'Dessus'], ['front', 'Avant'], ['rear', 'Arrière']];

export function TwinToolbar({ mode, setMode, onView, autoRotate, setAutoRotate, onReset, full = false, onFull }) {
  return (
    <div className="twin-toolbar3d">
      <div className="twin-seg" role="group" aria-label="Affichage de la carrosserie">
        {MODES.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className={mode === id ? 'on' : ''} onClick={() => setMode(id)} aria-pressed={mode === id}>
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>
      <div className="twin-seg" role="group" aria-label="Vue">
        {VIEWS.map(([id, label]) => (
          <button key={id} type="button" onClick={() => onView(id)}>{label}</button>
        ))}
        <button type="button" className={autoRotate ? 'on' : ''} onClick={() => setAutoRotate(!autoRotate)} title="Rotation automatique" aria-pressed={autoRotate}>
          <RotateCw size={13} />
        </button>
        <button type="button" onClick={onReset} title="Recentrer"><LocateFixed size={13} /></button>
        {onFull && (
          <button
            type="button"
            className={`twin-full-btn${full ? ' on' : ''}`}
            onClick={onFull}
            title={full ? 'Quitter le plein écran (Échap)' : 'Plein écran'}
            aria-pressed={Boolean(full)}
          >
            {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        )}
      </div>
    </div>
  );
}

export function TwinLegend() {
  return (
    <div className="twin-legend">
      <span><i className="dot critical" /> Critique</span>
      <span><i className="dot warning" /> Alerte</span>
      <span><i className="dot select" /> Pièce choisie</span>
      <span className="twin-legend-hint">Glisser : tourner · molette : zoom · clic : pièce</span>
    </div>
  );
}

// Rapports de la boîte : N 1 2 3 4 5 (manuelle) ou P R N D S M (automatique), le courant allumé
export function GearStrip({ liveData, autoBox, gearsTotal }) {
  const gd = gearDisplay(liveData);
  const state = liveData?.drive?.gear_state;
  let items;
  let active;
  if (autoBox) {
    items = ['P', 'R', 'N', 'D', 'S', 'M'];
    active = gd.lever || (gd.gear ? 'D' : state === 'neutral' ? 'N' : null);
  } else {
    const total = Math.max(Number(gearsTotal) || 5, gd.gear || 0, 4);
    items = ['N', ...Array.from({ length: total }, (_, i) => i + 1)];
    active = gd.gear || (state === 'neutral' ? 'N' : null);
  }
  return (
    <div className="twin-gearstrip" aria-label="Rapport engagé">
      {items.map((g) => (
        <span key={g} className={`twin-gearchip${g === active ? ' on' : ''}`}>{g}</span>
      ))}
      {autoBox && gd.gear && <span className="twin-gearstrip-sub">{gearName(gd.gear)}</span>}
    </div>
  );
}

// Bandeau « ↑ 2e → 3e » à chaque changement de rapport (ou de position du levier)
export function ShiftBanner({ liveData }) {
  const gd = gearDisplay(liveData);
  const prev = useRef({ gear: gd.gear, lever: gd.lever });
  const [banner, setBanner] = useState(null);
  useEffect(() => {
    const p = prev.current;
    if (gd.gear && p.gear && gd.gear !== p.gear) {
      setBanner({ text: `${gearName(p.gear)} → ${gearName(gd.gear)}`, kind: gd.gear > p.gear ? 'up' : 'down', ts: Date.now() });
    } else if (gd.lever && p.lever && gd.lever !== p.lever) {
      setBanner({ text: `Levier ${p.lever} → ${gd.lever}`, kind: 'lever', ts: Date.now() });
    }
    if (gd.gear) p.gear = gd.gear;
    if (gd.lever) p.lever = gd.lever;
  }, [gd.gear, gd.lever]);
  useEffect(() => {
    if (!banner) return undefined;
    const id = setTimeout(() => setBanner(null), 3000);
    return () => clearTimeout(id);
  }, [banner]);
  if (!banner) return null;
  return (
    <div key={banner.ts} className={`twin-shift ${banner.kind}`}>
      <span className="twin-shift-arrow">{banner.kind === 'up' ? '↑' : banner.kind === 'down' ? '↓' : '⇄'}</span>
      {banner.text}
    </div>
  );
}

export const SYSTEM_ICONS = {
  engine: Flame, exhaust: Wind, cooling: Thermometer, gearbox: Cog, brakes: Disc,
  safety: ShieldCheck, electric: BatteryCharging, body: Car, network: Network
};

function systemReading(id, liveData) {
  const gd = gearDisplay(liveData);
  switch (id) {
    case 'engine': return hasNum(liveData?.rpm) ? `${Math.round(liveData.rpm).toLocaleString('fr-FR')} tr/min` : '';
    case 'cooling': return hasNum(liveData?.temp) ? `${fmtNum(liveData.temp)} °C` : '';
    case 'electric': return hasNum(liveData?.volt) ? `${fmtNum(liveData.volt, 1)} V` : '';
    case 'gearbox': return liveData ? gd.big : '';
    case 'brakes': return hasNum(liveData?.speed) ? `${fmtNum(liveData.speed)} km/h` : '';
    default: return '';
  }
}

// État des systèmes : icône, nom, OK ou nombre de codes (avec icône de gravité), valeur lue
export function SystemsGrid({ systems, liveData, onPick, compact }) {
  return (
    <div className={`twin-systems${compact ? ' compact' : ''}`}>
      {systems.map((s) => {
        const Icon = SYSTEM_ICONS[s.id] || Car;
        const StatusIcon = s.level === 'critical' ? OctagonAlert : s.level === 'warning' ? TriangleAlert : CircleCheck;
        const reading = compact ? '' : systemReading(s.id, liveData);
        return (
          <button key={s.id} type="button" className={`twin-sys ${s.level}`} onClick={() => onPick?.(s)}
            title={`${s.label} : ${s.count ? `${s.count} code${s.count > 1 ? 's' : ''} défaut` : 'aucun code défaut'}`}>
            <span className="twin-sys-icon"><Icon size={compact ? 14 : 16} /></span>
            <span className="twin-sys-body">
              {!compact && <span className="twin-sys-name">{s.label}</span>}
              <span className="twin-sys-meta">
                <span className="twin-sys-status">
                  <StatusIcon size={12} /> {s.count ? (compact ? s.count : `${s.count} code${s.count > 1 ? 's' : ''}`) : 'OK'}
                </span>
                {reading && <span className="twin-sys-reading">{reading}</span>}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
