import React, { useEffect, useMemo, useState } from 'react';
import { Car, Copy, FileText, RotateCcw, Search } from 'lucide-react';
import { apiFetch } from '../api';
import BrandLogo from './BrandLogo';
import { brandLogoKey } from '../lib/brandLogo';

function DetailGrid({ pairs }) {
  return (
    <div>
      {pairs
        .filter(([, val]) => val)
        .map(([label, value, highlight, customColor]) => (
          <div key={label} className="vin-detail-row">
            <div className="vin-detail-label">{label}</div>
            <div
              className={`vin-detail-value ${highlight ? 'highlight' : ''}`}
              style={customColor ? { color: customColor } : undefined}
            >
              {value}
            </div>
          </div>
        ))}
    </div>
  );
}

export default function VinSection({
  initialVin,
  activeVehicle,
  liveData,
  lastVinData,
  setLastVinData,
  onVinUrlChange,
  onVehicleApplied,
  onOpenReport,
  notify
}) {
  const [vinInput, setVinInput] = useState(initialVin || '');
  const [loading, setLoading] = useState(false);
  const [equipSearch, setEquipSearch] = useState('');
  const [equipCat, setEquipCat] = useState('all');

  async function runDecode(rawVin, updateUrl = true) {
    const clean = (rawVin ?? vinInput).trim().toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
    setVinInput(clean);
    if (clean.length < 11) {
      notify('VIN trop court (min 11 caractères)', 'error');
      return;
    }
    if (updateUrl && onVinUrlChange) onVinUrlChange(clean);
    setLoading(true);
    try {
      const json = await apiFetch(`/api/vin/${encodeURIComponent(clean)}`);
      setLastVinData(json.data);
      setEquipCat('all');
      setEquipSearch('');
    } catch (e) {
      notify(e.message || 'Erreur lors du décodage VIN', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialVin && initialVin.length >= 11 && lastVinData?.vin !== initialVin) {
      runDecode(initialVin, false);
    }
  }, [initialVin]);

  function handleUseActiveVin() {
    const vin = activeVehicle?.vin || liveData?.vin || '';
    if (vin.length < 11) {
      notify('Aucun VIN enregistré sur le véhicule actif', 'error');
      return;
    }
    runDecode(vin);
  }

  async function handleApplyVehicle() {
    if (!lastVinData?.vehicle) return;
    const v = lastVinData.vehicle;
    const f = (v.fuelType || '').toLowerCase();
    const fuel = f.includes('diesel')
      ? 'diesel'
      : f.includes('élect')
      ? 'electric'
      : f.includes('hybri')
      ? 'hybrid'
      : 'gasoline';
    try {
      const json = await apiFetch('/api/obd/vehicle', {
        method: 'POST',
        body: JSON.stringify({
          make: v.make || '',
          model: v.model || '',
          year: v.year || '',
          engine: v.engineDesc || v.displacement || '',
          fuel,
          vin: lastVinData.vin || ''
        })
      });
      onVehicleApplied(json.data);
      notify('Véhicule appliqué depuis le VIN ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Erreur application véhicule', 'error');
    }
  }

  const eq = lastVinData?.equipment || [];
  const categories = useMemo(() => [...new Set(eq.map((e) => e.category || 'Équipement'))], [eq]);
  const filteredEquip = useMemo(
    () =>
      eq.filter((e) => {
        const matchCat = equipCat === 'all' || (e.category || 'Équipement') === equipCat;
        const q = equipSearch.toLowerCase();
        const matchQ = !q || (e.label || '').toLowerCase().includes(q) || (e.value || '').toLowerCase().includes(q);
        return matchCat && matchQ;
      }),
    [eq, equipCat, equipSearch]
  );

  const v = lastVinData?.vehicle || {};
  const mfr = lastVinData?.manufacturer || {};
  const a = lastVinData?.analysis || {};
  const obd = lastVinData?.obdProfile || {};
  const cd = a.checkDigit || {};
  // Marque identifiée par le VIN et logo disponible : le logo remplace l'icône voiture
  const hasLogo = Boolean(brandLogoKey(v.make));
  const fuelColor = (v.fuelType || '').toLowerCase().includes('diesel')
    ? 'var(--orange)'
    : (v.fuelType || '').toLowerCase().includes('élect')
    ? 'var(--cyan)'
    : (v.fuelType || '').toLowerCase().includes('hybri')
    ? 'var(--purple)'
    : 'var(--green)';

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div className="card-title">🔍 Décodeur VIN &amp; Identification Constructeur</div>
          <span className="card-badge ok">ISO-3779 · Base 98 Marques</span>
        </div>
        <p style={{ fontSize: '0.82rem', color: 'var(--text2)', marginBottom: 14 }}>
          Identification complète du châssis (WMI, VDS, VIS), vérification ISO-3779, spécifications moteur, protocoles OBD-II, dotation et génération directe du rapport atelier.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runDecode();
          }}
          className="vin-input-row"
        >
          <input
            className="vin-input"
            value={vinInput}
            onChange={(e) => setVinInput(e.target.value.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, ''))}
            placeholder="Ex: VF3WC9HXC34524751"
            maxLength={17}
          />
          <button className="action-btn" type="submit" disabled={loading}>
            <Search size={15} /> Analyser le VIN
          </button>
        </form>

        <div className="vin-presets">
          <span
            style={{
              fontSize: '0.72rem',
              color: vinInput.length === 17 ? 'var(--green)' : vinInput.length >= 11 ? 'var(--cyan)' : 'var(--text3)'
            }}
          >
            {vinInput.length} / 17 caractères
          </span>
          <span style={{ color: 'var(--border)' }}>•</span>
          <button type="button" className="vin-chip" onClick={handleUseActiveVin}>🚗 VIN actif</button>
          <button type="button" className="vin-chip" onClick={() => runDecode('VF3WC9HXC34524751')}>Peugeot 207</button>
          <button type="button" className="vin-chip" onClick={() => runDecode('LB6WC9HXC34500112')}>Haval H6</button>
          <button type="button" className="vin-chip" onClick={() => runDecode('VF1LUB00145123456')}>Renault</button>
        </div>

        {loading && (
          <div style={{ textAlign: 'center', padding: 24, color: 'var(--cyan)' }}>
            ⏳ Analyse ISO-3779 &amp; interrogation base constructeur en cours…
          </div>
        )}
      </div>

      {lastVinData && !loading && (
        <div>
          <div className="card" style={{ borderColor: 'rgba(0,229,255,0.22)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, paddingBottom: 14, borderBottom: '1px solid rgba(255,255,255,0.06)', marginBottom: 14 }}>
              <div className="vin-identity">
                <BrandLogo make={v.make} size={72} />
                <div>
                  <h2 style={{ fontSize: '1.25rem' }}>
                    {hasLogo ? '' : '🚗 '}{v.make || 'Véhicule'} {v.model || ''}{' '}
                    <span style={{ color: 'var(--cyan)' }}>{v.year ? `(${v.year})` : ''}</span>
                  </h2>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text2)', marginTop: 4 }}>
                    {mfr.name || v.make} • {v.engineDesc || v.fuelType || 'Fiche Technique Constructeur'}
                  </div>
                  {hasLogo && (
                    <div className="vin-verified">
                      ✓ Marque identifiée par le VIN{a.wmi ? ` (WMI ${a.wmi})` : ''}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span className="card-badge ok">{lastVinData.source || 'Inovaria WMI'}</span>
                <span className={`card-badge ${cd.valid ? 'ok' : cd.isNorthAmerica ? 'error' : 'warn'}`}>
                  {a.checksum || 'ISO-3779'}
                </span>
              </div>
            </div>

            <div className="vin-segments-wrap">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: '0.72rem', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: 1.2 }}>
                  Décomposition ISO-3779 (17 positions)
                </span>
                <span className="mono" style={{ fontSize: '0.88rem', color: 'var(--cyan)' }}>{lastVinData.vin}</span>
              </div>
              <div className="vin-chars-row">
                {(lastVinData.vin || '').split('').map((ch, idx) => {
                  const pos = idx + 1;
                  const seg =
                    pos <= 3
                      ? 'seg-wmi'
                      : pos <= 8
                      ? 'seg-vds'
                      : pos === 9
                      ? 'seg-chk'
                      : pos === 10
                      ? 'seg-yr'
                      : pos === 11
                      ? 'seg-plt'
                      : 'seg-vis';
                  return (
                    <div key={pos} className={`vin-char-box ${seg}`} title={`Position ${pos}`}>
                      <span className="ch">{ch}</span>
                      <span className="pos">{pos}</span>
                    </div>
                  );
                })}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 14, fontSize: '0.72rem', color: 'var(--text2)', marginTop: 8 }}>
                <span>● 1-3 WMI (Constructeur)</span>
                <span style={{ color: '#b394ff' }}>● 4-8 VDS (Modèle / Moteur)</span>
                <span style={{ color: 'var(--green)' }}>● 9 Clé ISO</span>
                <span style={{ color: 'var(--yellow)' }}>● 10 Année</span>
                <span style={{ color: 'var(--orange)' }}>● 11 Usine</span>
                <span>● 12-17 N° Série</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  className="action-btn"
                  onClick={() => onOpenReport({ vin: lastVinData.vin, make: v.make, model: v.model })}
                >
                  <FileText size={15} /> Générer le Rapport Voiture
                </button>
                <button className="action-btn success" onClick={handleApplyVehicle}>
                  <Car size={15} /> Appliquer au diagnostic
                </button>
                <button
                  className="topbar-btn"
                  onClick={() =>
                    navigator.clipboard?.writeText(lastVinData.vin).then(() => notify(`VIN copié : ${lastVinData.vin}`, 'ok'))
                  }
                >
                  <Copy size={14} /> Copier le VIN
                </button>
              </div>
              <button
                className="topbar-btn"
                onClick={() => {
                  setVinInput('');
                  setLastVinData(null);
                }}
              >
                <RotateCcw size={14} /> Nouveau VIN
              </button>
            </div>
          </div>

          <div className="stats-row">
            <div className="stat-card">
              <div className="stat-label">Constructeur</div>
              <div className="stat-value" style={{ fontSize: '1.15rem' }}>{v.make || '—'}</div>
              <div className="stat-sub">{mfr.country || mfr.region || '—'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Modèle &amp; Année</div>
              <div className="stat-value" style={{ fontSize: '1.15rem' }}>{v.model || 'Standard'}</div>
              <div className="stat-sub">{v.year ? `Année ${v.year}` : 'Année non spécifiée'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Motorisation</div>
              <div className="stat-value" style={{ fontSize: '1.15rem' }}>{v.fuelType || '—'}</div>
              <div className="stat-sub">{v.power || v.displacement || v.engineDesc || '—'}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Bus Diagnostic</div>
              <div className="stat-value" style={{ fontSize: '1.15rem' }}>{obd.category || 'Auto'}</div>
              <div className="stat-sub">{obd.protocols || 'OBD-II CAN'}</div>
            </div>
          </div>

          <div className="vin-two-col">
            <div className="card">
              <div className="card-header"><div className="card-title">🏭 Constructeur &amp; Assemblage</div></div>
              <DetailGrid
                pairs={[
                  ['Constructeur', mfr.name],
                  ['Siège social', mfr.address],
                  ["Usine d'assemblage", a.plant],
                  ['Pays', mfr.country],
                  ['Région', mfr.region]
                ]}
              />
            </div>

            <div className="card">
              <div className="card-header"><div className="card-title">🔬 Structure ISO-3779</div></div>
              <DetailGrid
                pairs={[
                  ['VIN complet', a.vinEntered, true],
                  ['Longueur', a.length ? `${a.length} caractères` : ''],
                  ['WMI (Pos. 1–3)', a.wmi, true],
                  ['VDS (Pos. 4–9)', a.vds, true],
                  ['VIS (Pos. 10–17)', a.vis, true],
                  ['Code année (Pos. 10)', a.yearIdentifier ? `${a.yearIdentifier} → ${a.yearDecoded || '?'}` : ''],
                  ['Numéro de série', a.serialNumber],
                  ['Clé contrôle ISO-3779', a.checksum]
                ]}
              />
            </div>

            <div className="card">
              <div className="card-header"><div className="card-title">⚙️ Motorisation &amp; Châssis</div></div>
              <DetailGrid
                pairs={[
                  ['Marque', v.make],
                  ['Modèle', v.model],
                  ['Carrosserie', v.bodyClass],
                  ['Carburant', v.fuelType, false, fuelColor],
                  ['Moteur', v.engineDesc],
                  ['Cylindrée', v.displacement],
                  ['Puissance', v.power],
                  ['Cylindres', v.cylinders],
                  ['Architecture', v.engineConfig],
                  ['Transmission', v.driveType],
                  ['Boîte de vitesses', v.transmission],
                  ['Portes / Direction', [v.doors ? `${v.doors} portes` : '', v.steeringLocation].filter(Boolean).join(' · ')]
                ]}
              />
            </div>

            <div className="card">
              <div className="card-header"><div className="card-title">🔧 Protocole OBD &amp; Entretien</div></div>
              <DetailGrid
                pairs={[
                  ['Protocoles supportés', obd.protocols],
                  ['Catégorie', obd.category],
                  ['Plage modèle catalogue', obd.modelRange],
                  ['Motorisations connues', obd.knownEngines],
                  ['Codes WMI associés', (obd.wmiList || []).join(', ')]
                ]}
              />
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {(lastVinData.maintenancePlan || []).slice(0, 3).map((m, idx) => (
                  <div
                    key={idx}
                    style={{
                      background: 'var(--bg3)',
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      padding: '8px 12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 10,
                      alignItems: 'center',
                      fontSize: '0.78rem'
                    }}
                  >
                    <span>
                      <strong style={{ color: 'var(--cyan)' }}>{m.interval}</strong> — {m.item}
                    </span>
                    <span className={`card-badge ${m.priority === 'Critique' ? 'error' : m.priority === 'Haute' ? 'warn' : 'ok'}`}>
                      {m.priority}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {eq.length > 0 && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">🛡️ Équipements &amp; Systèmes Embarqués ({filteredEquip.length})</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="field-control"
                    style={{ width: 180, padding: '6px 10px' }}
                    value={equipSearch}
                    onChange={(e) => setEquipSearch(e.target.value)}
                    placeholder="Filtrer équipement…"
                  />
                  <select
                    className="field-control"
                    style={{ width: 'auto', padding: '6px 10px' }}
                    value={equipCat}
                    onChange={(e) => setEquipCat(e.target.value)}
                  >
                    <option value="all">Toutes catégories ({eq.length})</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="vin-equip-grid">
                {filteredEquip.map((e, i) => (
                  <div key={i} className="vin-equip-item">
                    <span style={{ color: 'var(--green)', fontWeight: 700 }}>✓</span>
                    <span style={{ flex: 1, fontSize: '0.8rem', fontWeight: 500 }}>
                      {e.label}
                      {e.value && e.value !== 'Standard' && e.value !== 'Série' ? ` — ${e.value}` : ''}
                    </span>
                    {e.category && (
                      <span style={{ fontSize: '0.66rem', color: 'var(--cyan)', background: 'rgba(0,229,255,0.08)', padding: '2px 7px', borderRadius: 6 }}>
                        {e.category}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
