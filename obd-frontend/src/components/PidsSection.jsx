import React, { useEffect, useMemo, useState } from 'react';
import { Bell, BellRing, Download, LineChart, Search, Trash2, X } from 'lucide-react';
import { apiFetch } from '../api';
import { niceStep, ticks } from '../lib/scale';
import XYChart, { CHART_COLORS } from './XYChart';

// Tous les PID que la voiture annonce (obd-backend/all_pids.js) :
//  - tableau : valeur décodée, unité, octets bruts, âge de la lecture, recherche et filtre ;
//  - graphique de n'importe quelle valeur (15 dernières minutes, un graphique par valeur) ;
//  - alertes de seuil mini / maxi par valeur, surveillées par le serveur, journal des dépassements ;
//  - export CSV du tableau et des courbes.
// Les PID des groupes rapide (chaque seconde) et lent (toutes les 10 s) du boîtier viennent de
// la trame ; les autres sont lus en boucle, quelques-uns par cycle.
const GROUP = { rapide: 'chaque seconde', lent: 'toutes les 10 s', boucle: 'en boucle' };
const WINDOWS = [1, 5, 15];
const MAX_CHARTS = 6;
const LIMIT_FILL = 'rgba(255, 82, 82, 0.12)';
const SEL_KEY = 'obd_pids_charts';
// Pas de zéros inutiles (« 1,6 % », pas « 1,600 % ») ; plus de décimales pour les petites valeurs
const fmtVal = (v) => (typeof v === 'number' && Number.isFinite(v)
  ? v.toLocaleString('fr-FR', { maximumFractionDigits: Math.abs(v) >= 100 ? 1 : Math.abs(v) >= 10 ? 2 : 3 })
  : '—');
const valueText = (v) => (v.text !== undefined ? v.text : `${fmtVal(v.value)}${v.unit ? ` ${v.unit}` : ''}`);
const ageText = (s) => (s === null || s === undefined ? '—' : s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);
const clock = (t) => new Date(t).toLocaleTimeString('fr-FR');

// ─── CSV (séparateur « ; » et virgule décimale : ouverture directe dans Excel en français) ───
function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function downloadCsv(name, rows) {
  const csv = rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Courbes affichées : lien « /pids?courbes=0F,ATRV » (à partager), sinon le dernier choix
function loadSelection() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('courbes');
    if (fromUrl) return fromUrl.toUpperCase().split(',').filter((k) => /^(?:[0-9A-F]{2}(?:\.\d{1,2})?|ATRV)$/.test(k)).slice(0, MAX_CHARTS);
    const x = JSON.parse(localStorage.getItem(SEL_KEY) || '[]');
    return Array.isArray(x) ? x.filter((k) => typeof k === 'string').slice(0, MAX_CHARTS) : [];
  } catch {
    return [];
  }
}

export default function PidsSection({ liveData, notify }) {
  const [data, setData] = useState(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(loadSelection);
  const [windowMin, setWindowMin] = useState(5);
  const [hist, setHist] = useState(null);
  const [editing, setEditing] = useState(null);   // clé dont on règle l'alerte
  const [showLog, setShowLog] = useState(false);

  // Valeurs : toutes les 2 s
  useEffect(() => {
    let alive = true;
    const load = () => apiFetch('/api/obd/pids').then((j) => alive && setData(j.data || null)).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // Courbes choisies : toutes les 3 s
  const selKey = selected.join(',');
  useEffect(() => {
    try { localStorage.setItem(SEL_KEY, JSON.stringify(selected)); } catch { /* stockage indisponible */ }
    if (!selected.length) { setHist(null); return undefined; }
    let alive = true;
    const load = () => apiFetch(`/api/obd/pids/history?keys=${encodeURIComponent(selKey)}&minutes=15`)
      .then((j) => alive && setHist(j.data || null)).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, [selKey]);

  function toggleChart(key) {
    setSelected((s) => {
      if (s.includes(key)) return s.filter((k) => k !== key);
      if (s.length >= MAX_CHARTS) {
        notify(`${MAX_CHARTS} graphiques au plus : retirez-en un d’abord`, 'error');
        return s;
      }
      return [...s, key];
    });
  }

  async function saveAlert(key, min, max) {
    try {
      const j = await apiFetch('/api/obd/pids/alerts', { method: 'POST', body: JSON.stringify({ key, min, max }) });
      setData(j.data || null);
      setEditing(null);
      notify(min === null && max === null ? 'Alerte supprimée' : 'Alerte enregistrée ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Alerte non enregistrée', 'error');
    }
  }

  async function clearLog() {
    if (!window.confirm('Vider le journal des alertes ?')) return;
    try {
      const j = await apiFetch('/api/obd/pids/alerts/clear-log', { method: 'POST', body: '{}' });
      setData(j.data || null);
    } catch (e) {
      notify(e.message || 'Journal non vidé', 'error');
    }
  }

  const rows = data?.rows || [];
  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => {
    if (filter === 'values' && !r.values.length) return false;
    if (filter === 'missing' && r.values.length) return false;
    if (filter === 'alerts' && !r.values.some((v) => v.alert || v.alerting)) return false;
    if (!q) return true;
    return `${r.pid} ${r.name} ${r.values.map((v) => v.label).join(' ')}`.toLowerCase().includes(q);
  });
  const withValues = rows.filter((r) => r.values.length).length;
  const metaOf = useMemo(() => {
    const m = new Map();
    rows.forEach((r) => r.values.forEach((v) => m.set(v.key, { name: r.name, label: v.label, unit: v.unit, alert: v.alert })));
    return m;
  }, [data]);

  function exportTable() {
    if (!rows.length) { notify('Rien à exporter', 'error'); return; }
    const out = [['PID', 'Nom', 'Valeur', 'Détail', 'Unité', 'Octets bruts', 'Lecture', 'Âge (s)']];
    rows.forEach((r) => {
      if (!r.values.length) out.push([r.pid, r.name, '', '', '', r.raw, GROUP[r.group] || r.group, r.ageS]);
      r.values.forEach((v) => out.push([r.pid, r.name, v.text !== undefined ? v.text : v.value, v.label, v.unit, r.raw, GROUP[r.group] || r.group, r.ageS]));
    });
    downloadCsv('obd_tous_les_pid', out);
  }

  function exportCurves() {
    const series = hist?.series || {};
    const out = [['Heure', 'Clé', 'PID', 'Nom', 'Détail', 'Valeur', 'Unité']];
    Object.entries(series).forEach(([key, pts]) => {
      const m = hist.meta?.[key] || metaOf.get(key) || {};
      pts.forEach(([t, v]) => out.push([new Date(t).toLocaleString('fr-FR'), key, m.pid || key.split('.')[0], m.name, m.label, v, m.unit]));
    });
    if (out.length === 1) { notify('Choisissez d’abord des valeurs à tracer (icône graphique)', 'error'); return; }
    downloadCsv('obd_courbes_pid', out);
  }

  const active = data?.active || [];
  const log = data?.log || [];

  return (
    <div>
      {active.length > 0 && (
        <div className="pids-alert-banner" role="alert">
          <BellRing size={16} />
          <div>
            {active.map((a) => (
              <div key={a.key}>
                <strong>{a.name}</strong> : {fmtVal(a.value)} {a.unit} — {a.kind === 'max' ? 'au-dessus du maxi' : 'en dessous du mini'} {fmtVal(a.limit)} {a.unit}
                <span className="drive-dim"> · depuis {clock(a.at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div className="card-title">🧾 Tous les PID de la voiture</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="topbar-btn" onClick={exportTable} title="Toutes les valeurs du tableau, au format CSV">
              <Download size={13} /> Exporter le tableau
            </button>
          </div>
        </div>
        <div className="drive-dim" style={{ marginBottom: 8 }}>
          {data?.supportedKnown
            ? `${data.supportedCount} PID annoncés par la voiture · ${withValues} lus.`
            : data?.source === 'simulator'
              ? 'Simulateur : seuls les PID des groupes rapide et lent sont simulés.'
              : 'Liste des PID annoncés pas encore reçue (boîtier pas connecté, ou firmware sans la lecture de tous les PID).'}
          {' '}Les PID principaux sont lus chaque seconde ou toutes les 10 s ; les autres en boucle, quelques-uns par
          cycle (un tour complet prend 10 à 30 s moteur tournant). Une valeur sans formule sûre est montrée en octets bruts.
          {data?.source === 'simulator' && ' Source actuelle : simulateur.'}
        </div>

        <div className="pids-tools">
          <label className="pids-search">
            <Search size={14} />
            <input className="field-control" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher : température, 0C, O2…" />
          </label>
          <select className="field-control" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 'auto' }}>
            <option value="all">Tous ({rows.length})</option>
            <option value="values">Avec une valeur ({withValues})</option>
            <option value="missing">Annoncés, pas encore lus ({rows.length - withValues})</option>
            <option value="alerts">Avec une alerte</option>
          </select>
        </div>

        <div className="pids-table-wrap">
          <table className="perf-table pids-table">
            <thead>
              <tr><th>PID</th><th>Nom</th><th>Valeur</th><th>Lecture</th><th>Octets bruts</th><th>Âge</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.pid}>
                  <td className="mono">{r.pid}</td>
                  <td>{r.name}</td>
                  <td>
                    {!r.values.length ? (
                      <span className="drive-dim">{r.raw ? 'brut seulement' : 'pas encore lu'}</span>
                    ) : r.values.map((v) => (
                      <div key={v.key} className={`pids-value${v.alerting ? ' alerting' : ''}`}>
                        {v.label && <span className="drive-dim">{v.label} : </span>}
                        <strong>{valueText(v)}</strong>
                        {v.value !== undefined && (
                          <>
                            <button className={`pids-icon${selected.includes(v.key) ? ' on' : ''}`} onClick={() => toggleChart(v.key)}
                              title={selected.includes(v.key) ? 'Retirer le graphique' : 'Tracer cette valeur'} aria-label="Graphique">
                              <LineChart size={13} />
                            </button>
                            <button className={`pids-icon${v.alert ? ' on' : ''}`} onClick={() => setEditing(editing === v.key ? null : v.key)}
                              title={v.alert ? `Alerte : ${alertText(v.alert, v.unit)}` : 'Régler une alerte de seuil'} aria-label="Alerte">
                              {v.alerting ? <BellRing size={13} /> : <Bell size={13} />}
                            </button>
                            {v.alert && <span className="drive-dim pids-limit">{alertText(v.alert, v.unit)}</span>}
                          </>
                        )}
                        {editing === v.key && (
                          <AlertEditor value={v} onSave={(min, max) => saveAlert(v.key, min, max)} onCancel={() => setEditing(null)} />
                        )}
                      </div>
                    ))}
                  </td>
                  <td className="drive-dim">{GROUP[r.group] || r.group}</td>
                  <td className="mono drive-dim">{r.raw || '—'}</td>
                  <td className="drive-dim">{ageText(r.ageS)}</td>
                </tr>
              ))}
              {!shown.length && (
                <tr><td colSpan={6} className="drive-dim">{rows.length ? 'Aucun PID ne correspond.' : 'En attente des données du boîtier…'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><LineChart size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Graphiques</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="pids-windows" role="group" aria-label="Durée affichée">
              {WINDOWS.map((w) => (
                <button key={w} className={`topbar-btn${windowMin === w ? ' active' : ''}`} onClick={() => setWindowMin(w)}>{w} min</button>
              ))}
            </div>
            <button className="topbar-btn" onClick={exportCurves} title="Points des courbes affichées (15 dernières minutes), au format CSV">
              <Download size={13} /> Exporter les courbes
            </button>
          </div>
        </div>
        {!selected.length ? (
          <div className="drive-dim">
            Cliquez sur l’icône graphique d’une valeur du tableau pour la tracer ({MAX_CHARTS} au plus). Le serveur garde les
            15 dernières minutes de chaque valeur.
          </div>
        ) : (
          <div className="pids-charts">
            {selected.map((key) => (
              <PidChart key={key} k={key} meta={hist?.meta?.[key] || metaOf.get(key)} alert={metaOf.get(key)?.alert}
                points={hist?.series?.[key] || []} windowMin={windowMin} onRemove={() => toggleChart(key)} />
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title"><Bell size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Alertes de seuil</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="topbar-btn" onClick={() => setShowLog((x) => !x)}>{showLog ? 'Masquer' : 'Voir'} le journal ({log.length})</button>
            {log.length > 0 && <button className="topbar-btn" onClick={clearLog}><Trash2 size={13} /> Vider</button>}
          </div>
        </div>
        <AlertList alerts={data?.alerts || {}} metaOf={metaOf} active={active} onEdit={(k) => { setFilter('alerts'); setEditing(k); }}
          onDelete={(k) => saveAlert(k, null, null)} />
        <div className="drive-dim" style={{ marginTop: 6 }}>
          Le serveur surveille ces seuils à chaque valeur reçue, même page fermée. Exemples : tension batterie mini 12,2 V
          moteur arrêté (13,2 V moteur tournant), liquide de refroidissement maxi 105 °C, huile maxi 130 °C.
        </div>
        {showLog && (
          <table className="perf-table" style={{ marginTop: 8 }}>
            <thead><tr><th>Début</th><th>Valeur</th><th>Seuil</th><th>Pic</th><th>Fin</th></tr></thead>
            <tbody>
              {log.map((e) => (
                <tr key={e.id}>
                  <td>{new Date(e.at).toLocaleString('fr-FR')}</td>
                  <td>{e.name}</td>
                  <td>{e.kind === 'max' ? 'maxi' : 'mini'} {fmtVal(e.limit)} {e.unit}</td>
                  <td>{fmtVal(e.peak)} {e.unit}</td>
                  <td>{e.endedAt
                    ? <>{clock(e.endedAt)}{e.endReason ? <span className="drive-dim"> · {e.endReason === 'plus lue' ? 'valeur plus lue' : e.endReason}</span> : null}</>
                    : <strong style={{ color: 'var(--orange)' }}>en cours</strong>}</td>
                </tr>
              ))}
              {!log.length && <tr><td colSpan={5} className="drive-dim">Aucun dépassement enregistré.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function alertText(a, unit) {
  const u = unit ? ` ${unit}` : '';
  if (a.min !== null && a.max !== null) return `${fmtVal(a.min)} à ${fmtVal(a.max)}${u}`;
  if (a.min !== null) return `mini ${fmtVal(a.min)}${u}`;
  return `maxi ${fmtVal(a.max)}${u}`;
}

function AlertEditor({ value, onSave, onCancel }) {
  const [min, setMin] = useState(value.alert?.min ?? '');
  const [max, setMax] = useState(value.alert?.max ?? '');
  const parse = (s) => (String(s).trim() === '' ? null : Number(String(s).replace(',', '.')));
  const lo = parse(min), hi = parse(max);
  const bad = (lo !== null && !Number.isFinite(lo)) || (hi !== null && !Number.isFinite(hi)) || (lo !== null && hi !== null && lo >= hi);
  return (
    <div className="pids-alert-edit">
      <label>Mini <input className="field-control mono" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} placeholder="aucun" /></label>
      <label>Maxi <input className="field-control mono" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} placeholder="aucun" /></label>
      <span className="drive-dim">{value.unit}</span>
      <button className="action-btn" disabled={bad || (lo === null && hi === null && !value.alert)} onClick={() => onSave(lo, hi)}>
        {lo === null && hi === null ? 'Supprimer' : 'Enregistrer'}
      </button>
      <button className="topbar-btn" onClick={onCancel} aria-label="Fermer"><X size={13} /></button>
      {bad && <span className="tire-error">Deux nombres, le mini plus petit que le maxi.</span>}
    </div>
  );
}

function AlertList({ alerts, metaOf, active, onEdit, onDelete }) {
  const keys = Object.keys(alerts);
  if (!keys.length) {
    return <div className="drive-dim">Aucune alerte. Réglez-en une avec la cloche à côté d’une valeur du tableau.</div>;
  }
  const on = new Set(active.map((a) => a.key));
  return (
    <div className="pids-alert-list">
      {keys.map((k) => {
        const m = metaOf.get(k) || {};
        return (
          <div key={k} className={`pids-alert-item${on.has(k) ? ' alerting' : ''}`}>
            {on.has(k) ? <BellRing size={13} /> : <Bell size={13} />}
            <span><strong>{m.name || k}</strong>{m.label ? ` · ${m.label}` : ''} : {alertText(alerts[k], m.unit)}</span>
            {on.has(k) && <strong className="pids-alert-on">dépassé</strong>}
            <button className="link-btn" onClick={() => onEdit(k)}>modifier</button>
            <button className="link-btn" onClick={() => onDelete(k)}>supprimer</button>
          </div>
        );
      })}
    </div>
  );
}

// Une valeur sur les dernières minutes : x en secondes avant maintenant. Seuils d'alerte en
// zones rouges (au-delà du maxi, en deçà du mini).
function PidChart({ k, meta, alert, points, windowMin, onRemove }) {
  const now = Date.now();
  const span = windowMin * 60;
  const pts = points.filter(([t]) => t >= now - span * 1000).map(([t, v]) => ({ x: (t - now) / 1000, y: v, t }));
  const ys = pts.map((p) => p.y);
  if (alert?.min !== null && alert?.min !== undefined) ys.push(alert.min);
  if (alert?.max !== null && alert?.max !== undefined) ys.push(alert.max);
  let y0 = ys.length ? Math.min(...ys) : 0, y1 = ys.length ? Math.max(...ys) : 1;
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const yStep = niceStep(y1 - y0, 4);
  y0 = Math.floor(y0 / yStep) * yStep;
  y1 = Math.ceil(y1 / yStep) * yStep;
  // Seuil au bord du graphique : une graduation de plus, pour que sa zone rouge se voie
  if (alert?.max !== null && alert?.max !== undefined && y1 <= alert.max) y1 = alert.max + yStep;
  if (alert?.min !== null && alert?.min !== undefined && y0 >= alert.min) y0 = alert.min - yStep;
  const xStep = span <= 60 ? 10 : span <= 300 ? 60 : 180;
  const unit = meta?.unit || '';
  const yBands = [];
  if (alert?.max !== null && alert?.max !== undefined && alert.max < y1) yBands.push({ from: alert.max, to: y1, color: LIMIT_FILL, label: `Au-dessus du maxi (${fmtVal(alert.max)} ${unit})` });
  if (alert?.min !== null && alert?.min !== undefined && alert.min > y0) yBands.push({ from: y0, to: alert.min, color: LIMIT_FILL, label: `En dessous du mini (${fmtVal(alert.min)} ${unit})` });
  const last = pts[pts.length - 1];
  const xFmt = (v) => (v === 0 ? 'maint.' : Math.abs(v) < 60 ? `−${Math.abs(v)} s` : `−${Math.round(Math.abs(v) / 60)} min`);

  return (
    <div className="pids-chart">
      <div className="pids-chart-head">
        <div>
          <div className="perf-chart-title">{meta?.name || k}{meta?.label ? ` · ${meta.label}` : ''}</div>
          <div className="drive-dim">{last ? <>maintenant <strong>{fmtVal(last.y)} {unit}</strong> · {pts.length} points</> : 'pas de valeur sur cette durée'}</div>
        </div>
        <button className="topbar-btn" onClick={onRemove} aria-label="Retirer"><X size={13} /></button>
      </div>
      <XYChart
        height={170}
        xDomain={[-span, 0]}
        yDomain={[y0, y1]}
        xTicks={ticks(-span, 0, xStep)}
        yTicks={ticks(y0, y1, yStep)}
        xFormat={xFmt}
        yFormat={(v) => fmtVal(v)}
        yLabel={unit}
        series={[{ id: k, label: meta?.name || k, color: CHART_COLORS.blue, width: 2, points: pts, legend: false }]}
        yBands={yBands}
        tooltip={(x) => {
          if (!pts.length) return null;
          let best = pts[0];
          for (const p of pts) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
          if (Math.abs(best.x - x) > Math.max(5, span / 60)) return null;
          return { title: clock(best.t), rows: [{ label: meta?.label || meta?.name || k, value: `${fmtVal(best.y)} ${unit}`, color: CHART_COLORS.blue }] };
        }}
        ariaLabel={`${meta?.name || k} sur les ${windowMin} dernières minutes`}
      />
    </div>
  );
}
