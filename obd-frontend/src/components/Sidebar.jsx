import React from 'react';
import { buildPath } from '../routes';

export const NAV_GROUPS = [
  {
    title: 'Tableau de bord',
    items: [
      { id: 'dashboard', icon: '📊', label: "Vue d'ensemble", mobile: '📊 Vue' },
      { id: 'gauges', icon: '🔧', label: 'Capteurs Live', mobile: '🔧 Capteurs' },
      { id: 'charts', icon: '📈', label: 'Graphiques PID', mobile: '📈 Graphiques' },
      { id: 'performance', icon: '🏁', label: 'Moteur & Boîte', mobile: '🏁 Moteur' },
      { id: 'twin', icon: '🧬', label: 'Jumeau numérique 3D', mobile: '🧬 Jumeau 3D' },
      { id: 'map', icon: '🗺️', label: 'Carte & trajets', mobile: '🗺️ Carte' }
    ]
  },
  {
    title: 'Diagnostic',
    items: [
      { id: 'dtc', icon: '⚠️', label: 'Codes Défauts', mobile: '⚠️ DTC', badge: true },
      { id: 'systems', icon: '🔬', label: 'Moniteurs OBD', mobile: '🔬 Moniteurs' },
      { id: 'history', icon: '📋', label: 'Historique', mobile: '📋 Historique' },
      { id: 'reports', icon: '📄', label: 'Rapports Voitures', mobile: '📄 Rapports' }
    ]
  },
  {
    title: 'Véhicule',
    items: [
      { id: 'vehicle', icon: '🚗', label: 'Sélection Véhicule', mobile: '🚗 Véhicule' },
      { id: 'vin', icon: '🔍', label: 'Décodeur VIN', mobile: '🔍 VIN' },
      { id: 'catalogue', icon: '📚', label: 'Catalogue 98 Marques', mobile: '📚 Marques' }
    ]
  },
  {
    title: 'Système',
    items: [
      { id: 'controls', icon: '⚙️', label: 'Contrôles', mobile: '⚙️ Contrôles' }
    ]
  }
];

export default function Sidebar({ activeSection, onSelect, dtcCount }) {
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3001';

  return (
    <>
      <nav className="mobile-nav">
        {NAV_GROUPS.flatMap((g) => g.items).map((item) => (
          <a
            key={item.id}
            href={buildPath(item.id)}
            style={{ textDecoration: 'none' }}
            className={`mobile-nav-btn ${activeSection === item.id ? 'active' : ''}`}
            onClick={(e) => {
              e.preventDefault();
              onSelect(item.id);
            }}
          >
            {item.mobile}
            {item.badge && dtcCount > 0 ? ` (${dtcCount})` : ''}
          </a>
        ))}
      </nav>

      <aside className="sidebar">
        {NAV_GROUPS.map((group) => (
          <React.Fragment key={group.title}>
            <div className="sidebar-section">{group.title}</div>
            {group.items.map((item) => (
              <a
                key={item.id}
                href={buildPath(item.id)}
                style={{ textDecoration: 'none' }}
                className={`sidebar-item ${activeSection === item.id ? 'active' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  onSelect(item.id);
                }}
              >
                <span style={{ width: 20, textAlign: 'center' }}>{item.icon}</span>
                <span>{item.label}</span>
                {item.badge && dtcCount > 0 && (
                  <span className="sidebar-badge">{dtcCount}</span>
                )}
              </a>
            ))}
          </React.Fragment>
        ))}

        <div style={{ marginTop: 'auto', paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ fontSize: '0.68rem', color: 'var(--text3)', padding: 8 }}>
            Inovaria OBD II Studio React<br />
            Backend: <span className="mono">{host}</span>
          </div>
        </div>
      </aside>
    </>
  );
}
