import React, { useMemo } from 'react';
import { ArrowRight, CircleCheck, Maximize2, OctagonAlert, TriangleAlert } from 'lucide-react';
import TwinView from './TwinView';
import { ShiftBanner, SystemsGrid, TwinHud } from './TwinOverlay';
import { LivePill, vehicleName } from './TwinSection';
import { faultsByPart } from '../lib/dtcLocation';
import { faultSignature, gearDisplay, systemStatus, twinLive, twinSetup } from '../lib/twin';

// Carte du tableau de bord : la voiture 3D qui tourne seule, état des systèmes, pièces en
// défaut et rapport engagé ; un clic ouvre la page Jumeau numérique.
export default function TwinCard({ liveData, activeVehicle, onOpen }) {
  const sig = faultSignature(liveData);
  const faults = useMemo(() => faultsByPart(liveData), [sig]);
  const systems = useMemo(() => systemStatus(faults), [faults]);
  const setup = twinSetup(liveData, activeVehicle, faults);
  const gd = gearDisplay(liveData);
  const list = Object.values(faults).sort((a, b) => (a.level === b.level ? 0 : a.level === 'critical' ? -1 : 1));
  const codeCount = list.reduce((n, p) => n + p.codes.length, 0);
  const critical = list.some((p) => p.level === 'critical');
  const car = vehicleName(liveData, activeVehicle);

  return (
    <div className="card twin-hero">
      <div className="twin-head">
        <div className="twin-head-title">
          <span className="twin-head-icon">🧬</span>
          <div>
            <h2>Jumeau numérique</h2>
            <p>{car || 'Véhicule connecté'}</p>
          </div>
        </div>
        <div className="twin-head-badges">
          <LivePill liveData={liveData} />
          <span className={`twin-badge ${critical ? 'critical' : codeCount ? 'warning' : 'ok'}`}>
            {critical ? <OctagonAlert size={13} /> : codeCount ? <TriangleAlert size={13} /> : <CircleCheck size={13} />}
            {codeCount ? `${codeCount} code${codeCount > 1 ? 's' : ''} défaut` : 'Aucun code défaut'}
          </span>
          <button className="topbar-btn" onClick={onOpen} title="Ouvrir la voiture 3D en grand">
            <Maximize2 size={13} /> Ouvrir
          </button>
        </div>
      </div>
      <div className="twin-card-body">
        <div className="twin-view" onClick={onOpen} style={{ cursor: 'pointer' }}>
          <TwinView faults={faults} live={twinLive(liveData, gd)} compact height={270} onSelect={() => {}} {...setup} />
          <TwinHud liveData={liveData} compact />
          <ShiftBanner liveData={liveData} />
        </div>
        <div className="twin-side">
          <SystemsGrid systems={systems} liveData={liveData} compact onPick={onOpen} />
          {list.length === 0 ? (
            <div className="twin-empty small"><CircleCheck size={18} /><span>Aucune pièce en défaut.</span></div>
          ) : (
            <div className="twin-faults compact">
              {list.slice(0, 3).map((p) => (
                <div key={p.part} className={`twin-part ${p.level}`} onClick={onOpen} role="button" tabIndex={0}>
                  <div className="twin-part-title">
                    <span className="twin-part-name">
                      {p.level === 'critical' ? <OctagonAlert size={13} /> : <TriangleAlert size={13} />} {p.label}
                    </span>
                  </div>
                  <div className="twin-code"><span className="twin-code-id">{p.codes.map((c) => c.code).join(' · ')}</span></div>
                </div>
              ))}
              {list.length > 3 && (
                <button type="button" className="twin-link" onClick={onOpen}>
                  + {list.length - 3} autre{list.length - 3 > 1 ? 's' : ''} pièce{list.length - 3 > 1 ? 's' : ''} <ArrowRight size={12} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
