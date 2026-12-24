import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, FileDown, FileText, Printer, RefreshCw } from 'lucide-react';
import { API_BASE, apiFetch } from '../api';
import { fmtKm, fmtNum, hasNum } from '../lib/pids';
import { getClient, useClients } from '../lib/clients';
import { sourceLabel } from '../lib/sourceLabel';
import { ModulesGrid } from './ModulesCard';
import BrandLogo from './BrandLogo';
import OdometerField from './OdometerField';

// Durée « 1 h 05 min » / « 12 min »
function fmtDuration(sec) {
  if (!hasNum(sec)) return '—';
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}

function tripLabel(t) {
  const a = new Date(t.startedAt);
  const b = new Date(t.endedAt);
  const day = a.toLocaleDateString('fr-FR');
  const hm = (d) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${hm(a)} → ${hm(b)} · ${fmtNum(t.km, 1)} km${t.simulated ? ' (simulateur)' : ''}`;
}

// Résumé de l'analyse de conduite (le détail complet est dans le rapport expert PDF)
function DrivingSummary({ driving }) {
  const s = driving?.summary;
  if (!s) {
    return (
      <div style={{ color: 'var(--text3)', fontSize: '0.82rem', marginBottom: 12 }}>
        Aucun parcours enregistré pour ce véhicule : branchez le boîtier et roulez. Temps moteur, distance, consommation,
        zone verte, freinages et alertes rempliront alors l&apos;analyse de conduite du rapport expert PDF.
      </div>
    );
  }
  const alerts = (s.alerts || []).reduce((n, a) => n + (a.count || 0), 0);
  const fuelSub = hasNum(s.fuelL100)
    ? `estimée (${s.fuelSrc === 'map' ? 'pression collecteur' : 'débit d’air'})${s.fuelPart && hasNum(s.fuelCoverPct) ? ` · sur ${fmtNum(s.fuelCoverPct, 0)} % du temps moteur` : ''}`
    : s.fuelWhy === 'need_disp' ? 'cylindrée à renseigner (onglet Véhicule)'
      : s.fuelWhy === 'few' && s.fuelSrc ? `estimation en cours (${s.fuelSrc === 'map' ? 'pression collecteur' : 'débit d’air'}) : 2 min et 0,5 km nécessaires`
      : s.kind === 'diesel' ? 'non estimée sur un diesel' : 'non disponible';
  const tiles = [
    ['Distance', `${fmtNum(s.distanceKm, 1)} km`, `${s.tripCount} parcours`],
    ['Moteur tournant', fmtDuration(s.engineSec), `ralenti ${fmtNum(s.idlePct, 0)} %`],
    ['Vitesse moyenne', `${fmtNum(s.avgSpeedMoving, 0)} km/h`, `maxi ${fmtNum(s.maxSpeed, 0)} km/h`],
    ['Consommation', hasNum(s.fuelL100) ? `${fmtNum(s.fuelL100, 1)} l/100` : '—', fuelSub],
    ['Zone verte', hasNum(s.greenPct) ? `${fmtNum(s.greenPct, 0)} %` : '—', s.band ? `${s.band.lo}-${s.band.hi} tr/min` : ''],
    ['Freinages brusques', hasNum(s.harshBrakePer100) ? `${fmtNum(s.harshBrakePer100, 1)}` : '—', 'pour 100 km'],
    ['CO₂', hasNum(s.co2gkm) ? `${fmtNum(s.co2gkm, 0)} g/km` : '—', hasNum(s.co2kg) ? `${fmtNum(s.co2kg, 1)} kg émis` : ''],
    ['Alertes', String(alerts), `${(s.dtcs || []).length} code(s) défaut vus`]
  ];
  const from = new Date(s.startedAt).toLocaleString('fr-FR');
  const to = new Date(s.endedAt).toLocaleString('fr-FR');
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: '0.76rem', color: 'var(--text3)', marginBottom: 8 }}>
        Du {from} au {to}
        {driving.simulated && <span style={{ color: 'var(--orange)', fontWeight: 700 }}> · données du simulateur, pas une vraie voiture</span>}
      </div>
      <div className="stats-row">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="stat-card">
            <div className="stat-label">{label}</div>
            <div className="stat-value" style={{ fontSize: '1.15rem' }}>{value}</div>
            <div className="stat-sub">{sub}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Paramètres d'identification du véhicule d'un rapport (pour le recharger ou en faire le PDF)
function vehicleParams(report) {
  const v = report?.vehicle || {};
  return { vin: v.vin, make: v.make, model: v.model, year: v.year, engine: v.engine, fuel: v.fuel };
}

function DetailRows({ pairs }) {
  return (
    <div>
      {pairs
        .filter(([, val]) => val)
        .map(([label, val, highlight]) => (
          <div key={label} className="vin-detail-row">
            <div className="vin-detail-label">{label}</div>
            <div className={`vin-detail-value ${highlight ? 'highlight' : ''}`}>{val}</div>
          </div>
        ))}
    </div>
  );
}

// Kilométrage avec sa source et la date : « 123 456 km (lu par le boîtier le 04/12/2026) » ou
// « (relevé au compteur le …) » quand il a été saisi sur le site (voiture sans PID 01 A6) ;
// km roulés depuis le relevé : « ≈ 123 498 km estimés (relevé … + 42 km mesurés par le boîtier) »
function odometerText(o) {
  if (!o || !hasNum(o.km)) return '';
  const d = o.readAt ? new Date(o.readAt) : null;
  const date = d && !Number.isNaN(d.getTime()) ? ` le ${d.toLocaleDateString('fr-FR')}` : '';
  if (o.source === 'manual' && hasNum(o.driven) && o.driven >= 0.5 && hasNum(o.estKm)) {
    return `≈ ${fmtKm(o.estKm)} km estimés (relevé au compteur ${fmtKm(o.km)} km${date} + ${fmtKm(Math.round(o.driven))} km mesurés par le boîtier)`;
  }
  return `${fmtKm(o.km)} km (${o.source === 'manual' ? 'relevé au compteur' : 'lu par le boîtier'}${date})`;
}

export default function ReportsSection({ reportTarget, lastVinData, activeVin = '', onReportSelected, notify }) {
  const [fleet, setFleet] = useState([]);
  const [vinQuery, setVinQuery] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [techNotes, setTechNotes] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  // Client (carte grise) gardé sur cet appareil, relié au VIN
  const clients = useClients();
  // Autre voiture branchée (nouveau VIN : fiche créée sur le serveur) : liste des voitures relue
  const firstVin = useRef(true);
  useEffect(() => {
    if (firstVin.current) { firstVin.current = false; return; }
    loadFleet();
  }, [activeVin]);

  async function loadFleet() {
    try {
      const json = await apiFetch('/api/reports/fleet');
      const items = json.data || [];
      if (lastVinData?.vin && !items.some((f) => f.vin === lastVinData.vin)) {
        items.push({
          key: lastVinData.vin,
          vin: lastVinData.vin,
          make: lastVinData.vehicle?.make || 'Véhicule',
          model: lastVinData.vehicle?.model || '',
          year: lastVinData.vehicle?.year || '',
          engine: lastVinData.vehicle?.engineDesc || '',
          fuel: lastVinData.vehicle?.fuelType || '',
          isActive: false,
          sessionsCount: 0,
          activeDtcCount: 0
        });
      }
      setFleet(items);
      return items;
    } catch {
      notify('Impossible de charger la flotte véhicules', 'error');
      return [];
    }
  }

  async function fetchReport(params = {}, syncUrl = true) {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      const urlParams = {};
      Object.entries(params).forEach(([k, v]) => {
        if (v && k !== '_ts') {
          qs.set(k, v);
          urlParams[k] = v;
        }
      });
      if (syncUrl && onReportSelected && Object.keys(urlParams).length > 0) {
        onReportSelected(urlParams);
      }
      const json = await apiFetch(`/api/reports/vehicle?${qs.toString()}`);
      setReport(json.data);
    } catch (e) {
      notify(e.message || 'Erreur lors de la génération du rapport', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    (async () => {
      const items = await loadFleet();
      if (reportTarget) {
        fetchReport(reportTarget, false);
      } else if (items.length > 0) {
        const first = items[0];
        fetchReport({
          vin: first.vin,
          make: first.make,
          model: first.model,
          year: first.year,
          engine: first.engine,
          fuel: first.fuel
        });
      }
    })();
  }, [reportTarget]);

  function handleCustomVin(e) {
    e.preventDefault();
    const clean = vinQuery.trim().toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
    if (clean.length < 11) {
      notify('Entrez un VIN valide (11 à 17 caractères)', 'error');
      return;
    }
    fetchReport({ vin: clean });
  }

  // Rapport expert PDF fait par le serveur ; client, immatriculation et observations restent
  // dans ce navigateur, ils sont envoyés avec la demande
  async function downloadPdf() {
    if (!report || pdfBusy) return;
    setPdfBusy(true);
    try {
      const c = getClient(clients, report.vehicle?.vin);
      let tz = '';
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { tz = ''; }
      const res = await fetch(`${API_BASE}/api/reports/vehicle/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...vehicleParams(report),
          trip: report.driving?.selected || 'all',
          tz,
          client: c ? { name: c.name || '', plate: c.plate || '' } : null,
          notes: techNotes
        })
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Erreur HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const v = report.vehicle || {};
      const name = `Rapport_${[v.make, v.model, v.vin].filter(Boolean).join('_')}_${new Date().toISOString().slice(0, 10)}`
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      notify('Rapport PDF téléchargé ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Rapport PDF impossible', 'error');
    } finally {
      setPdfBusy(false);
    }
  }

  function changeTrip(trip) {
    if (!report) return;
    fetchReport({ ...vehicleParams(report), trip }, false);
  }

  function copySummary() {
    if (!report) return;
    const v = report.vehicle || {};
    const h = report.health || {};
    const c = getClient(clients, v.vin);
    const odoText = odometerText(report.odometer);
    const dtcLine = (report.dtcs || []).length
      ? report.dtcs.map((d) => `- ${d.code}: ${d.desc}`).join('\n')
      : '- Aucun code défaut';
    const m = report.modules;
    const modLine = !m
      ? ''
      : m.error
        ? `Calculateurs : ${m.error}`
        : [
            `Calculateurs (${new Date(m.scannedAt).toLocaleDateString('fr-FR')}) : ${m.summary.answering}/${m.summary.total} répondent, ${m.summary.faulty} en défaut`,
            ...m.modules.filter((x) => x.state === 'fault').map((x) => `- ${x.id} : ${x.dtcs.map((d) => d.full).join(', ')}`)
          ].join('\n');
    const text = [
      `RAPPORT ATELIER INOVARIA OBD II (${report.reportId})`,
      `Véhicule : ${v.make || ''} ${v.model || ''} ${v.year || ''}`.trim(),
      `VIN : ${v.vin || 'N/A'}`,
      odoText ? `Kilométrage : ${odoText}` : '',
      c ? `Client : ${[c.name, c.plate].filter(Boolean).join(' — ')}` : '',
      `Motorisation : ${v.engine || 'N/A'} (${v.fuel || 'N/A'})`,
      `Indice Santé : ${h.score}/100 — ${h.verdict?.label || ''}`,
      `Codes Défauts :\n${dtcLine}`,
      modLine,
      techNotes ? `Observations Technicien : ${techNotes}` : ''
    ]
      .filter(Boolean)
      .join('\n');
    navigator.clipboard?.writeText(text).then(() => notify('Résumé du rapport copié ✓', 'ok'));
  }

  function exportJson() {
    if (!report) return;
    const c = getClient(clients, report.vehicle?.vin);
    const payload = { ...report, ...(c ? { client: { name: c.name, plate: c.plate } } : {}), technicianNotes: techNotes };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const safeName = `${report.vehicle?.make || 'vehicule'}_${report.vehicle?.vin || 'rapport'}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    a.href = URL.createObjectURL(blob);
    a.download = `rapport_${safeName}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    notify('Rapport JSON téléchargé ✓', 'ok');
  }

  const v = report?.vehicle || {};
  const client = getClient(clients, v.vin);
  const h = report?.health || { score: 100, verdict: { code: 'ok', label: 'CONFORME', summary: '' }, checks: [] };
  const t = report?.telemetrySnapshot;
  const dtcs = report?.dtcs || [];
  const sessions = report?.sessions || [];
  const maint = report?.maintenancePlan || [];
  const mods = report?.modules || null;
  const scoreColor = h.score >= 85 ? 'var(--green)' : h.score >= 60 ? 'var(--orange)' : 'var(--red)';
  const verdictBadge = h.verdict?.code === 'ok' ? 'ok' : h.verdict?.code === 'warn' ? 'warn' : 'error';

  return (
    <div>
      <div className="card no-print">
        <div className="card-header">
          <div className="card-title">📄 Centre de Rapports Atelier — Par Véhicule</div>
          <button className="topbar-btn" onClick={loadFleet}>
            <RefreshCw size={14} /> Actualiser Flotte
          </button>
        </div>

        <p style={{ fontSize: '0.82rem', color: 'var(--text2)', marginBottom: 12 }}>
          Sélectionnez une voiture de l&apos;atelier ci-dessous ou saisissez un VIN pour générer son rapport complet d&apos;inspection, d&apos;analyse DTC, de santé capteurs et de plan d&apos;entretien.
        </p>

        <form onSubmit={handleCustomVin} className="vin-input-row" style={{ marginBottom: 14 }}>
          <input
            className="vin-input"
            value={vinQuery}
            onChange={(e) => setVinQuery(e.target.value.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, ''))}
            placeholder="Générer rapport pour un VIN (17 car.)…"
            maxLength={17}
            style={{ fontSize: '0.95rem', padding: '10px 14px' }}
          />
          <button className="action-btn" type="submit">
            <FileText size={15} /> Générer Rapport
          </button>
        </form>

        <div className="fleet-grid">
          {fleet.length === 0 ? (
            <div style={{ color: 'var(--text3)', fontSize: '0.84rem' }}>
              Aucun véhicule enregistré. Utilisez le Décodeur VIN ou sélectionnez un véhicule.
            </div>
          ) : (
            fleet.map((f) => {
              const selected =
                report &&
                ((f.vin && report.vehicle?.vin === f.vin) ||
                  (!f.vin && report.vehicle?.make === f.make && report.vehicle?.model === f.model));
              const fc = getClient(clients, f.vin);
              return (
                <div
                  key={f.key}
                  className={`fleet-card ${selected ? 'active' : ''}`}
                  onClick={() =>
                    fetchReport({
                      vin: f.vin,
                      make: f.make,
                      model: f.model,
                      year: f.year,
                      engine: f.engine,
                      fuel: f.fuel
                    })
                  }
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <BrandLogo make={f.make} size={30} className="small" />
                      <strong style={{ fontFamily: 'Orbitron', fontSize: '0.9rem' }}>
                        {f.make} {f.model}
                      </strong>
                    </span>
                    {f.isActive && <span className="card-badge ok">Actif</span>}
                  </div>
                  <div className="mono" style={{ fontSize: '0.74rem', color: 'var(--cyan)' }}>
                    {f.vin || 'VIN non renseigné'}
                  </div>
                  {fc && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text)' }}>
                      👤 {[fc.name, fc.plate].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  <div style={{ fontSize: '0.75rem', color: 'var(--text2)' }}>
                    {[f.year, f.engine].filter(Boolean).join(' • ') || 'Configuration standard'}
                  </div>
                  {f.sheetAt && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text3)' }}>
                      📋 Fiche enregistrée le {new Date(f.sheetAt).toLocaleDateString('fr-FR')}
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: 'var(--text2)' }}>
                    <span>{f.sessionsCount || 0} diagnostic(s)</span>
                    <span style={{ color: f.activeDtcCount > 0 ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
                      {f.activeDtcCount > 0 ? `${f.activeDtcCount} DTC actif(s)` : '✓ Sain'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {loading && (
        <div className="card" style={{ textAlign: 'center', padding: 30, color: 'var(--cyan)' }}>
          ⏳ Génération du rapport technique véhicule…
        </div>
      )}

      {!loading && report && (
        <div className="report-sheet">
          <div
            className="no-print"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text3)' }}>
              Rapport N° <span className="mono" style={{ color: 'var(--cyan)' }}>{report.reportId}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {(report.driving?.trips || []).length > 1 && (
                <select
                  className="field-control"
                  style={{ width: 'auto', padding: '7px 10px' }}
                  value={report.driving.selected || 'all'}
                  onChange={(e) => changeTrip(e.target.value)}
                  title="Période couverte par l'analyse de conduite et le PDF"
                >
                  <option value="all">Toute la période ({report.driving.trips.length} parcours)</option>
                  {report.driving.trips.map((t) => (
                    <option key={t.id} value={t.id}>{tripLabel(t)}</option>
                  ))}
                </select>
              )}
              <button className="action-btn" onClick={downloadPdf} disabled={pdfBusy}>
                <FileDown size={15} /> {pdfBusy ? 'Création du PDF…' : 'Rapport expert PDF'}
              </button>
              <button className="topbar-btn" onClick={() => window.print()}>
                <Printer size={14} /> Imprimer la page
              </button>
              <button className="topbar-btn" onClick={copySummary}>
                <Copy size={14} /> Copier Résumé
              </button>
              <button className="topbar-btn" onClick={exportJson}>
                <Download size={14} /> Exporter JSON
              </button>
            </div>
          </div>

          <div className="report-header-box">
            <div className="report-identity">
              <BrandLogo make={v.make} size={68} />
              <div>
              <div style={{ fontSize: '0.72rem', color: 'var(--cyan)', textTransform: 'uppercase', letterSpacing: 2, fontWeight: 700 }}>
                ⚡ {report.workshop} — Rapport Officiel Véhicule
              </div>
              <h2 style={{ fontSize: '1.35rem', margin: '6px 0 4px' }}>
                {v.make} {v.model} {v.year ? `(${v.year})` : ''}
              </h2>
              <div style={{ fontSize: '0.82rem', color: 'var(--text2)' }}>
                VIN : <span className="mono" style={{ color: 'var(--cyan)' }}>{v.vin || 'Non renseigné'}</span> • Généré le{' '}
                {new Date(report.generatedAt).toLocaleString('fr-FR')}
              </div>
              {client && (
                <div style={{ fontSize: '0.82rem', color: 'var(--text2)', marginTop: 2 }}>
                  Client : <strong>{client.name || '—'}</strong>
                  {client.plate ? <> • Immatriculation : <span className="mono">{client.plate}</span></> : null}
                </div>
              )}
              </div>
            </div>

            <div className="score-ring-box">
              <div>
                <div style={{ fontSize: '0.68rem', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: 1 }}>
                  Indice Santé
                </div>
                <div className="score-num" style={{ color: scoreColor }}>
                  {h.score}
                  <small style={{ fontSize: '0.45em', color: 'var(--text3)' }}>/100</small>
                </div>
              </div>
              <div>
                <span className={`card-badge ${verdictBadge}`} style={{ marginBottom: 4 }}>
                  {h.verdict?.label}
                </span>
                <div style={{ fontSize: '0.74rem', color: 'var(--text2)', maxWidth: 220 }}>{h.verdict?.summary}</div>
              </div>
            </div>
          </div>

          <div className="report-section-title">1. Fiche d&apos;Identification &amp; Spécifications Techniques</div>
          <div className="vin-two-col">
            <DetailRows
              pairs={[
                ['Marque / Modèle', `${v.make || '—'} ${v.model || ''}`.trim()],
                ['Année / Origine', [v.year, v.country].filter(Boolean).join(' • ')],
                ['Numéro de Châssis (VIN)', v.vin || 'Non renseigné', true],
                ['Kilométrage', odometerText(report?.odometer)],
                ['Client (carte grise)', client?.name],
                ['Immatriculation', client?.plate],
                ['Motorisation', v.engine || 'Standard']
              ]}
            />
            <DetailRows
              pairs={[
                ['Carburant', v.fuel],
                ['Puissance / Cylindrée', [v.power, v.displacement].filter(Boolean).join(' — ')],
                ['Transmission / Boîte', [v.driveType, v.transmission].filter(Boolean).join(' / ')],
                ['Protocole OBD-II', v.protocols]
              ]}
            />
          </div>
          <div className="no-print" style={{ margin: '10px 0 4px', maxWidth: 620 }}>
            <OdometerField
              vin={v.vin}
              manual={report.odometerManual}
              boxKm={report.odometer?.source === 'box' ? report.odometer.km : null}
              boxAt={report.odometer?.source === 'box' ? report.odometer.readAt : null}
              notify={notify}
              onSaved={() => fetchReport({ ...vehicleParams(report), trip: report.driving?.selected || 'all' }, false)}
            />
          </div>

          <div className="report-section-title">2. Analyse de Conduite &amp; Parcours</div>
          <DrivingSummary driving={report.driving} />

          <div className="report-section-title">3. Contrôles Automatisés des Systèmes</div>
          <div className="check-grid">
            {(h.checks || []).map((c, idx) => (
              <div key={idx} className={`check-card ${c.status === 'critical' ? 'critical' : c.status === 'warn' ? 'warn' : ''}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <strong style={{ fontSize: '0.84rem' }}>{c.system}</strong>
                  <span className={`card-badge ${c.status === 'ok' ? 'ok' : c.status === 'warn' ? 'warn' : 'error'}`}>
                    {c.status === 'ok' ? 'OK' : c.status === 'warn' ? 'À SURVEILLER' : 'CRITIQUE'}
                  </span>
                </div>
                <div className="mono" style={{ fontSize: '0.86rem', color: 'var(--cyan)', marginBottom: 4 }}>{c.value}</div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text2)' }}>{c.detail}</div>
              </div>
            ))}
          </div>

          <div className="report-section-title">
            4. Calculateurs du Véhicule
            {mods && !mods.error ? ` (${mods.summary.answering}/${mods.summary.total} répondent, ${mods.summary.faulty} en défaut)` : ''}
          </div>
          {!mods ? (
            <div style={{ color: 'var(--text3)', fontSize: '0.82rem', marginBottom: 12 }}>
              Calculateurs non lus pour ce véhicule (page Moniteurs, « Lire les calculateurs », voiture branchée).
            </div>
          ) : (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--text3)', marginBottom: 8 }}>
                Lecture du {new Date(mods.scannedAt).toLocaleString('fr-FR')} par le boîtier (UDS, adresses Ford)
              </div>
              {mods.error ? (
                <div style={{ color: 'var(--red)', fontSize: '0.82rem' }}>⚠ {mods.error}</div>
              ) : (
                <ModulesGrid catalog={report.moduleCatalog || []} scan={mods} compact />
              )}
            </div>
          )}

          <div className="report-section-title">5. Relevé Télémétrie Capteurs</div>
          {t ? (
            <div className="stats-row">
              <div className="stat-card">
                <div className="stat-label">Régime</div>
                <div className="stat-value">{fmtNum(t.rpm)} <small style={{ fontSize: '0.55em' }}>rpm</small></div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Temp. LDR</div>
                <div className="stat-value">{fmtNum(t.temp)} <small style={{ fontSize: '0.55em' }}>°C</small></div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Batterie</div>
                <div className="stat-value">{fmtNum(t.volt, 2)} <small style={{ fontSize: '0.55em' }}>V</small></div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Charge</div>
                <div className="stat-value">{fmtNum(t.load)} <small style={{ fontSize: '0.55em' }}>%</small></div>
              </div>
              {(hasNum(t.stft) || hasNum(t.ltft)) && (
                <div className="stat-card">
                  <div className="stat-label">STFT / LTFT</div>
                  <div className="stat-value" style={{ fontSize: '1.1rem' }}>{fmtNum(t.stft, 1)}% / {fmtNum(t.ltft, 1)}%</div>
                </div>
              )}
              {hasNum(t.frp) && (
                <div className="stat-card">
                  <div className="stat-label">Pression Rail</div>
                  <div className="stat-value">{fmtNum(t.frp)} <small style={{ fontSize: '0.55em' }}>bar</small></div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ color: 'var(--text3)', fontSize: '0.82rem', marginBottom: 12 }}>
              Aucune trame capteur enregistrée pour ce véhicule.
            </div>
          )}

          {t && [t.ff_rpm, t.ff_spd, t.ff_tmp, t.ff_load].some((x) => Number(x || 0) !== 0) && (
            <div className="freeze-box">
              <div style={{ fontWeight: 700, fontSize: '0.82rem', marginBottom: 6 }}>
                🧊 Données figées au déclenchement du défaut (freeze frame)
              </div>
              <div className="freeze-grid mono">
                <span>Régime : <strong>{fmtNum(t.ff_rpm)} tr/min</strong></span>
                <span>Vitesse : <strong>{fmtNum(t.ff_spd)} km/h</strong></span>
                <span>Temp. liquide : <strong>{fmtNum(t.ff_tmp)} °C</strong></span>
                <span>Charge : <strong>{fmtNum(t.ff_load)} %</strong></span>
              </div>
            </div>
          )}

          <div className="report-section-title">6. Analyse Détaillée des Codes Défauts ({dtcs.length})</div>
          {dtcs.length === 0 ? (
            <div style={{ color: 'var(--green)', fontSize: '0.84rem', padding: '6px 0' }}>
              ✅ Aucun code défaut enregistré pour ce véhicule.
            </div>
          ) : (
            dtcs.map((d, idx) => (
              <div key={`${d.code}-${idx}`} className={`dtc-item ${d.severity === 'critical' ? 'critical' : ''}`} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
                  <div>
                    <span className="dtc-code">{d.code}</span>
                    <strong style={{ marginLeft: 10, fontSize: '0.88rem' }}>{d.desc}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <span className="card-badge warn">{d.system || 'OBD-II'}</span>
                    <span className={`card-badge ${d.cleared ? 'ok' : 'error'}`}>
                      {d.activeNow ? 'Actif Live' : d.cleared ? 'Effacé' : 'Non effacé'} (x{d.occurrenceCount || 1})
                    </span>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, fontSize: '0.78rem', color: 'var(--text2)' }}>
                  <div><strong style={{ color: 'var(--text)' }}>Causes probables :</strong><br />• {(d.causes || []).join(' • ') || '—'}</div>
                  <div><strong style={{ color: 'var(--text)' }}>Symptômes :</strong><br />• {(d.symptoms || []).join(' • ') || '—'}</div>
                  <div><strong style={{ color: 'var(--cyan)' }}>Actions recommandées :</strong><br />• {(d.solutions || []).join(' • ') || '—'}</div>
                </div>
              </div>
            ))
          )}

          <div className="report-section-title">7. Plan d&apos;Entretien &amp; Préconisations Atelier</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 8 }}>
            {maint.map((m, idx) => (
              <div
                key={idx}
                style={{
                  background: 'var(--bg3)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 10,
                  alignItems: 'center',
                  fontSize: '0.8rem'
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, color: 'var(--cyan)' }}>{m.interval}</div>
                  <div style={{ color: 'var(--text2)', marginTop: 2 }}>{m.item}</div>
                </div>
                <span className={`card-badge ${m.priority === 'Critique' ? 'error' : m.priority === 'Haute' ? 'warn' : 'ok'}`}>
                  {m.priority}
                </span>
              </div>
            ))}
          </div>

          <div className="report-section-title">8. Historique des Interventions sur ce Véhicule ({report.sessionsTotal || 0})</div>
          {sessions.length === 0 ? (
            <div style={{ color: 'var(--text3)', fontSize: '0.82rem' }}>
              Aucune session enregistrée dans l&apos;historique pour ce véhicule.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="history-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Source</th>
                    <th>DTC</th>
                    <th>Temp / Volt</th>
                    <th>Statut</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="mono" style={{ fontSize: '0.75rem' }}>{new Date(s.created_at).toLocaleString('fr-FR')}</td>
                      <td style={{ fontSize: '0.76rem' }}>{sourceLabel(s.source) || '—'}</td>
                      <td className="mono" style={{ fontSize: '0.76rem', color: (s.dtc_codes || []).length ? 'var(--red)' : 'var(--green)' }}>
                        {(s.dtc_codes || []).join(', ') || 'Aucun'}
                      </td>
                      <td style={{ fontSize: '0.76rem' }}>{fmtNum(s.temp)}°C / {fmtNum(s.volt, 1)}V</td>
                      <td>{s.cleared ? <span style={{ color: 'var(--green)' }}>Effacé</span> : <span style={{ color: 'var(--orange)' }}>Actif</span>}</td>
                      <td style={{ fontSize: '0.76rem' }}>{s.notes || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="report-section-title">9. Observations &amp; Visa Technicien</div>
          <textarea
            className={`report-notes ${techNotes ? 'no-print' : ''}`}
            value={techNotes}
            onChange={(e) => setTechNotes(e.target.value)}
            placeholder="Saisissez vos remarques d'inspection, kilométrage relevé, pièces à commander…"
          />
          {techNotes && <div className="print-only report-notes-print">{techNotes}</div>}

          <div className="signature-row">
            <div className="signature-box">
              <div className="signature-label">Technicien — nom &amp; signature</div>
            </div>
            <div className="signature-box">
              <div className="signature-label">Client — « lu et approuvé »</div>
            </div>
          </div>
          <div className="print-only report-footer">
            {report.workshop} · Rapport {report.reportId} · {new Date(report.generatedAt).toLocaleString('fr-FR')}
          </div>
        </div>
      )}
    </div>
  );
}
