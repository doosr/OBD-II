import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, Save, UserRound } from 'lucide-react';
import { apiFetch } from '../api';
import { getClient, saveClient, useClients } from '../lib/clients';
import { fmtKm, hasNum } from '../lib/pids';
import { TIRE_SIZES, parseTire } from '../lib/tire';
import OdometerField from './OdometerField';
import { FUEL_LABELS, engineOptions, engineScore, modelCoversYear, vinEngineHints } from '../lib/engines';

const OTHER_ENGINE = '__other';
const engineKey = (modelName, label) => `${modelName}\u0001${label}`;

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
// Date d'une fiche gardée (« 24/12/2026 20:15 »)
const fmtDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

function optionStyle(selected) {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    background: 'var(--bg3)',
    padding: '10px 14px',
    borderRadius: 10,
    border: `1px solid ${selected ? 'var(--cyan)' : 'var(--border)'}`,
    cursor: 'pointer',
    fontSize: '0.84rem'
  };
}

export default function VehicleSection({
  brands,
  activeVehicle,
  liveData,
  onVehicleSaved,
  onOpenReport,
  notify
}) {
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [engine, setEngine] = useState('');
  const [engineOther, setEngineOther] = useState(false);   // « Autre » : motorisation saisie à la main
  const [fuel, setFuel] = useState('gasoline');
  // Conseil éco du boîtier : type de boîte et nombre de rapports ('' = non renseigné → 5)
  const [gearbox, setGearbox] = useState('manual');
  const [gears, setGears] = useState('');
  // Puissance / couple maxi (fiche constructeur, carte grise P.2 / P.4) : rapport optimal, performances
  const [power, setPower] = useState('');
  const [powerUnit, setPowerUnit] = useState('kW');
  const [powerRpm, setPowerRpm] = useState('');
  const [torqueNm, setTorqueNm] = useState('');
  const [torqueRpm, setTorqueRpm] = useState('');
  // Cylindrée (cm³, carte grise P.1) : consommation des moteurs sans débitmètre d'air (VW TSI…)
  const [dispCc, setDispCc] = useState('');
  // Obligatoire quand le boîtier signale que seule la cylindrée manque (pression collecteur lue,
  // pas de débitmètre, rien à tirer de la motorisation) et qu'elle n'est pas encore saisie
  const dispRequired = liveData?.fuel_why === 'need_disp' && !(Number(dispCc) >= 50);
  // Pneu (référence du flanc) : rayon de roulement et vitesse optimale (page Moteur & Boîte)
  const [tire, setTire] = useState('');
  const [specsEdited, setSpecsEdited] = useState(false);
  const [vinInput, setVinInput] = useState('');
  const [vinBusy, setVinBusy] = useState(false);
  // Marque / modèle changés : autre voiture (nouveau test, la précédente est enregistrée) ou simple correction
  const [otherCar, setOtherCar] = useState(true);

  // Seul le kilométrage au compteur a changé (enregistré ici ou sur la page Rapports) : les champs
  // en cours de saisie restent tels quels
  const prevVehicleRef = useRef(null);
  useEffect(() => {
    if (!activeVehicle) return;
    const prev = prevVehicleRef.current;
    prevVehicleRef.current = activeVehicle;
    const withoutOdo = (x) => JSON.stringify({ ...x, odometerManual: null });
    if (prev && JSON.stringify(prev.odometerManual ?? null) !== JSON.stringify(activeVehicle.odometerManual ?? null)
      && withoutOdo(prev) === withoutOdo(activeVehicle)) return;
    if (activeVehicle.make) setMake(activeVehicle.make);
    if (activeVehicle.model) setModel(activeVehicle.model);
    if (activeVehicle.year) setYear(String(activeVehicle.year));
    if (activeVehicle.engine) setEngine(activeVehicle.engine);
    if (activeVehicle.fuel) setFuel(activeVehicle.fuel);
    setGearbox(['auto', 'cvt'].includes(activeVehicle.gearbox) ? activeVehicle.gearbox : 'manual');
    setGears(Number(activeVehicle.gears) >= 4 ? String(activeVehicle.gears) : '');
    const kw = Number(activeVehicle.powerKw) || 0;
    setPower(kw ? String(powerUnit === 'ch' ? Math.round(kw / 0.7355) : kw) : '');
    setPowerRpm(activeVehicle.powerRpm || '');
    setTorqueNm(Number(activeVehicle.torqueNm) ? String(activeVehicle.torqueNm) : '');
    setTorqueRpm(activeVehicle.torqueRpm || '');
    setDispCc(Number(activeVehicle.displacementCc) ? String(activeVehicle.displacementCc) : '');
    setTire(activeVehicle.tire || '');
    setSpecsEdited(false);
    setEngineOther(false);
  }, [activeVehicle]);

  const editSpec = (setter) => (e) => { setter(e.target.value); setSpecsEdited(true); };
  function changePowerUnit(unit) {
    const v = Number(String(power).replace(',', '.'));
    if (v > 0 && unit !== powerUnit) setPower(String(unit === 'ch' ? Math.round(v / 0.7355) : Math.round(v * 0.7355 * 10) / 10));
    setPowerUnit(unit);
  }

  // VIN : détecté par le boîtier au branchement, ou saisi ici (choix gardé par le backend)
  const vinMode = activeVehicle?.vinMode === 'manual' ? 'manual' : 'auto';
  const ecuVin = liveData?.ecu_vin || '';   // VIN lu dans la voiture par le boîtier
  const activeVin = activeVehicle?.vin || '';

  useEffect(() => {
    if (activeVin) setVinInput(activeVin);
  }, [activeVin]);

  // Client de cette voiture (carte grise) : gardé sur cet appareil seulement, relié au VIN
  const clients = useClients();
  const client = getClient(clients, activeVin);
  const [clientName, setClientName] = useState('');
  const [clientPlate, setClientPlate] = useState('');

  useEffect(() => {
    setClientName(client?.name || '');
    setClientPlate(client?.plate || '');
  }, [activeVin, client?.name, client?.plate]);

  function handleSaveClient() {
    if (!saveClient(activeVin, { name: clientName, plate: clientPlate })) {
      notify('Client non enregistré : stockage du navigateur indisponible (navigation privée ?)', 'error');
      return;
    }
    notify(clientName.trim() || clientPlate.trim() ? 'Client enregistré sur cet appareil ✓' : 'Client effacé', 'ok');
  }

  async function changeVinMode(mode) {
    setVinBusy(true);
    try {
      const json = await apiFetch('/api/obd/vehicle/vin-mode', { method: 'POST', body: JSON.stringify({ mode }) });
      onVehicleSaved(json.data);
      notify(mode === 'auto' ? 'VIN : détection automatique par le boîtier' : 'VIN : saisie dans l’application', 'ok');
    } catch (e) {
      notify(e.message || 'Erreur changement de mode VIN', 'error');
    } finally {
      setVinBusy(false);
    }
  }

  async function applyVin() {
    const vin = vinInput.toUpperCase().replace(/[\s-]/g, '');
    if (!VIN_RE.test(vin)) {
      notify('VIN invalide : 17 caractères, chiffres et lettres sauf I, O et Q', 'error');
      return;
    }
    setVinBusy(true);
    try {
      const json = await apiFetch('/api/obd/vehicle/vin', { method: 'POST', body: JSON.stringify({ vin }) });
      onVehicleSaved(json.data);
      const v = json.data || {};
      const name = [v.make, v.model, v.year].filter((x) => x && x !== 'Inconnu' && x !== '—').join(' ');
      notify(
        json.fromProfile
          ? `Voiture déjà connue : fiche enregistrée reprise (${name})`
          : v.profileNew
            ? `Nouvelle voiture : ${name || v.vin} · fiche créée et ajoutée à la page Rapports`
            : json.decoded
            ? `VIN appliqué : ${name}`
            : 'VIN enregistré (décodage impossible : compléter marque et modèle)',
        'ok'
      );
    } catch (e) {
      notify(e.message || 'Erreur enregistrement du VIN', 'error');
    } finally {
      setVinBusy(false);
    }
  }

  const currentBrand = useMemo(
    () => brands.find((b) => b.name === make || b.id === make || b.name.toLowerCase().includes((make || '').toLowerCase())),
    [brands, make]
  );

  const models = currentBrand?.models || [];

  const years = useMemo(() => {
    const md = models.find((m) => m.name === model);
    const start = md?.start || 1995;
    const end = Math.min(md?.end || 2026, 2026);
    const arr = [];
    for (let y = end; y >= start; y -= 1) arr.push(String(y));
    return arr;
  }, [models, model]);

  // ─── Motorisation : choix parmi celles du modèle (catalogue), proposées d'après le VIN ───
  // Modèle pas encore choisi (VIN décodé sans modèle) : motorisations de tous les modèles de la
  // marque vendus cette année-là ; en choisir une choisit aussi le modèle.
  const vinHints = useMemo(() => vinEngineHints(activeVehicle, liveData), [activeVehicle, liveData?.readiness_known, liveData?.diesel, liveData?.source]);
  const currentModel = models.find((m) => m.name === model) || null;
  const engineGroups = useMemo(() => {
    const list = currentModel ? [currentModel] : models.filter((m) => modelCoversYear(m, year || vinHints?.year));
    return list
      .map((m) => ({
        model: m,
        options: engineOptions(m).map((o) => ({ ...o, key: engineKey(m.name, o.label), score: engineScore(o, vinHints) }))
      }))
      .filter((g) => g.options.length);
  }, [models, currentModel, year, vinHints]);
  const allEngineOptions = engineGroups.flatMap((g) => g.options.map((o) => ({ ...o, modelName: g.model.name })));
  const bestScore = Math.max(0, ...allEngineOptions.map((o) => o.score));
  // Proposée d'après le VIN : la mieux placée, si le carburant ou la cylindrée la désigne vraiment
  const proposed = bestScore >= 3 ? allEngineOptions.filter((o) => o.score === bestScore) : [];
  const selectedEngine = currentModel ? allEngineOptions.find((o) => o.modelName === model && o.label === engine) : null;
  const engineValue = selectedEngine ? selectedEngine.key : (engineOther || (engine && engine !== '—') ? OTHER_ENGINE : '');

  function pickEngine(o) {
    if (o.modelName !== model) setModel(o.modelName);
    setEngine(o.label);
    setEngineOther(false);
    if (o.fuel) setFuel(o.fuel);
  }

  function onEngineSelect(value) {
    if (value === OTHER_ENGINE) {
      setEngineOther(true);
      return;
    }
    setEngineOther(false);
    if (!value) {
      setEngine('');
      return;
    }
    const o = allEngineOptions.find((x) => x.key === value);
    if (o) pickEngine(o);
  }

  const norm = (x) => String(x || '').trim().toLowerCase();
  const carChanged = Boolean(activeVehicle) &&
    ((norm(make) && norm(make) !== norm(activeVehicle.make)) || (norm(model) && norm(model) !== norm(activeVehicle.model)));

  function specsPayload() {
    const p = Number(String(power).replace(',', '.')) || 0;
    return {
      powerKw: powerUnit === 'ch' ? Math.round(p * 0.7355 * 10) / 10 : p,
      powerRpm: powerRpm.trim(),
      torqueNm: Number(torqueNm) || 0,
      torqueRpm: torqueRpm.trim(),
      displacementCc: Number(dispCc) || 0,
      tire: parsedTire ? parsedTire.ref : ''
    };
  }

  const parsedTire = parseTire(tire);

  async function handleSave() {
    if (tire.trim() && !parsedTire) {
      notify('Pneu : référence illisible (exemple : 205/55 R16 91V)', 'error');
      return;
    }
    if (dispCc.trim() && !(Number(dispCc) >= 50 && Number(dispCc) <= 10000)) {
      notify('Cylindrée : en cm³, exemple 1197 (carte grise P.1)', 'error');
      return;
    }
    try {
      const json = await apiFetch('/api/obd/vehicle', {
        method: 'POST',
        body: JSON.stringify({
          make, model, year, engine, fuel, gearbox, gears: gears ? Number(gears) : 0,
          // Autre voiture sans nouvelle saisie : les caractéristiques de la précédente ne la suivent pas
          ...(carChanged && otherCar && !specsEdited ? {} : specsPayload()),
          // true : la voiture précédente est enregistrée et un nouveau test commence ; false : correction
          newTest: carChanged ? otherCar : false
        })
      });
      onVehicleSaved(json.data);
      notify(carChanged && otherCar ? 'Nouvelle voiture enregistrée · nouveau test ✓' : 'Véhicule enregistré ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Erreur enregistrement véhicule', 'error');
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🚗 Sélection du Véhicule</div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label className="field-label">Numéro de châssis (VIN)</label>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <label style={optionStyle(vinMode === 'auto')}>
            <input
              type="radio"
              name="vinMode"
              checked={vinMode === 'auto'}
              disabled={vinBusy}
              onChange={() => changeVinMode('auto')}
            />
            <span>Détection automatique (lu par le boîtier au branchement)</span>
          </label>
          <label style={optionStyle(vinMode === 'manual')}>
            <input
              type="radio"
              name="vinMode"
              checked={vinMode === 'manual'}
              disabled={vinBusy}
              onChange={() => changeVinMode('manual')}
            />
            <span>Saisie dans l&apos;application</span>
          </label>
        </div>

        {vinMode === 'auto' ? (
          <div style={{ fontSize: '0.82rem', color: 'var(--text2)' }}>
            {ecuVin ? (
              <>
                VIN lu dans la voiture : <strong className="mono">{ecuVin}</strong>
                {activeVin === ecuVin
                  ? (activeVehicle?.profileNew
                    ? ' — nouvelle voiture ✓ : fiche créée et ajoutée à la page Rapports'
                    : activeVehicle?.profileAt ? ' — voiture déjà connue ✓ : sa fiche enregistrée est reprise' : ' — véhicule détecté ✓')
                  : ' — décodage en cours…'}
                {liveData?.vin_make && (
                  <div style={{ marginTop: 4, color: 'var(--text3)' }}>
                    Décodé par le boîtier : {liveData.vin_make}
                    {liveData.vin_country ? ` · assemblé en ${liveData.vin_country}` : ''}
                    {liveData.vin_year ? ` · année ${liveData.vin_year} (probable)` : ''}
                  </div>
                )}
              </>
            ) : (
              <>
                En attente du boîtier : brancher le câble et mettre le contact.
                {activeVin ? <> Dernier VIN : <span className="mono">{activeVin}</span></> : null}
              </>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="field-control mono"
              style={{ maxWidth: 260 }}
              maxLength={17}
              value={vinInput}
              onChange={(e) => setVinInput(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === 'Enter' && applyVin()}
              placeholder="17 caractères (ex. VF3…)"
            />
            <button className="action-btn" disabled={vinBusy} onClick={applyVin}>
              <Check size={15} /> Appliquer le VIN
            </button>
            <span style={{ fontSize: '0.78rem', color: 'var(--text3)' }}>
              {vinInput.replace(/[\s-]/g, '').length}/17
              {ecuVin && ecuVin !== activeVin ? <> · lu par le boîtier : <span className="mono">{ecuVin}</span> (ignoré)</> : null}
            </span>
          </div>
        )}

        {/* Compteur kilométrique lu par le boîtier (01 A6) : surtout les voitures de 2019 et après.
            Sinon, relevé au compteur saisi ici (gardé par VIN, repris dans le rapport PDF) */}
        {hasNum(liveData?.odometer) ? (
          <div style={{ fontSize: '0.82rem', color: 'var(--text2)', marginTop: 8 }}>
            Kilométrage lu dans la voiture : <strong className="mono">{fmtKm(liveData.odometer)} km</strong>
          </div>
        ) : VIN_RE.test(activeVin) ? (
          <div style={{ marginTop: 10, maxWidth: 620 }}>
            <OdometerField
              vin={activeVin}
              manual={activeVehicle?.odometerManual}
              note={liveData?.obd_ready ? 'Non fourni par cette voiture (PID OBD 01 A6)' : ''}
              notify={notify}
            />
          </div>
        ) : liveData?.obd_ready ? (
          <div style={{ fontSize: '0.82rem', color: 'var(--text3)', marginTop: 8 }}>
            Kilométrage : non fourni par cette voiture (PID OBD 01 A6, présent surtout sur les voitures de 2019 et après)
          </div>
        ) : null}
      </div>

      <div style={{ marginBottom: 16 }}>
        <label className="field-label">
          <UserRound size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          Client (carte grise)
        </label>
        {activeVin ? (
          <>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="field-control"
                style={{ maxWidth: 260 }}
                maxLength={80}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Nom du titulaire"
              />
              <input
                className="field-control mono"
                style={{ maxWidth: 180 }}
                maxLength={20}
                value={clientPlate}
                onChange={(e) => setClientPlate(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === 'Enter' && handleSaveClient()}
                placeholder="Immatriculation"
              />
              <button className="action-btn" onClick={handleSaveClient}>
                <Save size={15} /> Enregistrer le client
              </button>
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text3)', marginTop: 6 }}>
              Relié au VIN <span className="mono">{activeVin}</span>. Gardé seulement sur cet appareil
              (téléphone ou PC) : jamais envoyé au serveur, à Warsha ni à l&apos;IA.
            </div>
          </>
        ) : (
          <div style={{ fontSize: '0.82rem', color: 'var(--text2)' }}>
            Il faut d&apos;abord le VIN de la voiture : lu par le boîtier, ou tapé en « Saisie dans
            l&apos;application » (case E de la carte grise).
          </div>
        )}
      </div>

      <div className="vehicle-grid">
        <div>
          <label className="field-label">Marque</label>
          <select
            className="field-control"
            value={currentBrand?.name || make}
            onChange={(e) => {
              setMake(e.target.value);
              setModel('');
              setYear('');
              setEngine('');            // motorisations d'une autre marque
              setEngineOther(false);
            }}
          >
            <option value="">— Sélectionner une marque —</option>
            {brands.map((b) => (
              <option key={b.id} value={b.name}>
                {b.name} ({b.country})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="field-label">Modèle</label>
          <select
            className="field-control"
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setYear('');
              if (selectedEngine) setEngine('');   // motorisation de l'ancien modèle ; une saisie libre reste
            }}
          >
            <option value="">— Sélectionner un modèle —</option>
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="field-label">Année</label>
          <select className="field-control" value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">— Sélectionner l&apos;année —</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="field-label">Motorisation</label>
          <select className="field-control" value={engineValue} onChange={(e) => onEngineSelect(e.target.value)}>
            <option value="">
              {engineGroups.length ? '— Choisir la motorisation —' : make ? '— Choisir d’abord le modèle —' : '— Choisir d’abord la marque —'}
            </option>
            {engineGroups.map((g) => {
              const opts = g.options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}{o.fuel ? ` — ${FUEL_LABELS[o.fuel]}` : ''}{proposed.some((p) => p.key === o.key) ? '  ★ d’après le VIN' : ''}
                </option>
              ));
              // Modèle pas encore choisi (ou « Inconnu » après le VIN) : une rubrique par modèle
              return currentModel ? opts : <optgroup key={g.model.name} label={`${g.model.name} (${g.model.years || ''})`}>{opts}</optgroup>;
            })}
            <option value={OTHER_ENGINE}>Autre (saisir la motorisation)…</option>
          </select>
          {engineValue === OTHER_ENGINE && (
            <input
              className="field-control"
              style={{ marginTop: 6 }}
              value={engine === '—' ? '' : engine}
              onChange={(e) => setEngine(e.target.value)}
              placeholder="1.5T / 2.0 HDi…"
            />
          )}
          <div style={{ fontSize: '0.74rem', marginTop: 4, color: 'var(--text3)' }}>
            {vinHints ? (
              <>
                D’après le VIN :{' '}
                {[
                  vinHints.year,
                  vinHints.fuel ? `${vinHints.fuel === 'spark' ? 'essence (allumage commandé)' : FUEL_LABELS[vinHints.fuel].toLowerCase()} (${vinHints.fuelSource})` : '',
                  vinHints.engineText ? `moteur « ${vinHints.engineText} »` : ''
                ].filter(Boolean).join(' · ') || 'pas d’indication sur le moteur'}
                {proposed.length === 1 && proposed[0].label !== engine && (
                  <>
                    {' '}→{' '}
                    <button type="button" className="link-btn" onClick={() => pickEngine(proposed[0])}>
                      prendre {proposed[0].label}{currentModel ? '' : ` (${proposed[0].modelName})`}
                    </button>
                  </>
                )}
              </>
            ) : (
              'Le VIN (lu par le boîtier ou saisi plus haut) permet de proposer la bonne motorisation.'
            )}
          </div>
        </div>

        <div>
          <label className="field-label">Boîte de vitesses (mode économique)</label>
          <select className="field-control" value={gearbox} onChange={(e) => setGearbox(e.target.value)}>
            <option value="manual">Manuelle</option>
            <option value="auto">Automatique (BVA, DCT, DSG, EDC, EAT…)</option>
            <option value="cvt">Variation continue (CVT, e-CVT, IVT…)</option>
          </select>
        </div>

        <div>
          <label className="field-label">{gearbox === 'cvt' ? 'Rapports simulés (mode manuel de la CVT)' : 'Nombre de rapports'}</label>
          <select
            className="field-control"
            value={gears}
            onChange={(e) => setGears(e.target.value)}
            title={gearbox === 'cvt'
              ? 'CVT qui imite des rapports (« CVT 9 vitesses ») : leur nombre ; saisissez leurs rapports dans la page Moteur & Boîte pour les reconnaître'
              : 'Sert au rapport engagé (apprentissage exact) et, en boîte manuelle, au conseil éco du boîtier'}
          >
            <option value="">{gearbox === 'cvt' ? 'Aucun (variation continue seule)' : 'Non renseigné (5 par défaut)'}</option>
            <option value="4">4 vitesses</option>
            <option value="5">5 vitesses</option>
            <option value="6">6 vitesses</option>
            <option value="7">7 vitesses</option>
            <option value="8">8 vitesses</option>
            <option value="9">9 vitesses</option>
            <option value="10">10 vitesses</option>
          </select>
        </div>

        <div>
          <label className="field-label">Puissance maxi (carte grise P.2 en kW)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="field-control" inputMode="decimal" value={power} onChange={editSpec(setPower)} placeholder={powerUnit === 'kW' ? '110' : '150'} />
            <select className="field-control" style={{ width: 72 }} value={powerUnit} onChange={(e) => changePowerUnit(e.target.value)}>
              <option value="kW">kW</option>
              <option value="ch">ch</option>
            </select>
          </div>
        </div>

        <div>
          <label className="field-label">à (tr/min) — carte grise P.4</label>
          <input className="field-control" inputMode="numeric" value={powerRpm} onChange={editSpec(setPowerRpm)} placeholder="4000" />
        </div>

        <div>
          <label className="field-label">Couple maxi (N·m)</label>
          <input className="field-control" inputMode="numeric" value={torqueNm} onChange={editSpec(setTorqueNm)} placeholder="320" />
        </div>

        <div>
          <label className="field-label">à (tr/min) — ex. 1750-2500</label>
          <input className="field-control" value={torqueRpm} onChange={editSpec(setTorqueRpm)} placeholder="1750-2500" />
        </div>

        <div>
          <label className="field-label">
            Cylindrée (cm³) — carte grise P.1
            {dispRequired && <span style={{ color: 'var(--orange)', fontWeight: 700 }}> · obligatoire</span>}
          </label>
          <input className="field-control" inputMode="numeric" value={dispCc} onChange={editSpec(setDispCc)}
            style={dispRequired ? { borderColor: 'var(--orange)' } : undefined}
            placeholder={activeVehicle?.dispAutoL > 0 ? String(Math.round(activeVehicle.dispAutoL * 1000)) : 'ex. 1197'} />
          <div style={{ fontSize: '0.74rem', marginTop: 4, color: dispRequired ? 'var(--orange)' : 'var(--text3)' }}>
            {dispRequired
              ? 'Obligatoire pour cette voiture : pas de débitmètre d’air, la consommation se calcule avec la cylindrée. Recopiez la case P.1 de la carte grise (ex. 1197)'
              : Number(dispCc) >= 50
                ? 'Sert à estimer la consommation quand le moteur n’a pas de débitmètre d’air'
                : activeVehicle?.dispAutoL > 0
                  ? `D’après la motorisation : ${Math.round(activeVehicle.dispAutoL * 1000)} cm³ (utilisée tant que ce champ est vide ; la carte grise, case P.1, est plus précise)`
                  : 'À renseigner pour la consommation des moteurs sans débitmètre d’air (VW TSI…) : case P.1 de la carte grise'}
          </div>
        </div>

        <div>
          <label className="field-label">Pneu (référence du flanc)</label>
          <input className="field-control mono" list="tire-sizes-vehicle" maxLength={40} value={tire} onChange={editSpec(setTire)} placeholder="205/55 R16 91V" />
          <datalist id="tire-sizes-vehicle">{TIRE_SIZES.map((t) => <option key={t} value={t} />)}</datalist>
          <div style={{ fontSize: '0.74rem', marginTop: 4, color: tire.trim() && !parsedTire ? 'var(--orange)' : 'var(--text3)' }}>
            {parsedTire
              ? <>Rayon de roulement <strong>{Math.round(parsedTire.rollingRadiusMm)} mm</strong> · Ø {Math.round(parsedTire.diameterMm)} mm · {Math.round(parsedTire.revPerKm)} tours de roue/km</>
              : tire.trim() ? 'Référence illisible : exemple 205/55 R16 91V' : 'Sur le flanc du pneu ou l’étiquette de la portière'}
          </div>
        </div>
      </div>

      {carChanged && (
        <label style={{ marginTop: 14, display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.8rem', color: 'var(--text2)', cursor: 'pointer' }}>
          <input type="checkbox" checked={otherCar} onChange={(e) => setOtherCar(e.target.checked)} />
          C’est une autre voiture : enregistrer le diagnostic de {[activeVehicle?.make, activeVehicle?.model].filter(Boolean).join(' ') || 'la précédente'}{' '}
          dans l’historique et commencer un nouveau test (décocher pour une simple correction)
        </label>
      )}

      <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button className="action-btn" onClick={handleSave}>
          <Save size={15} /> Enregistrer Véhicule
        </button>
        <select
          className="field-control"
          style={{ width: 'auto' }}
          value={fuel}
          onChange={(e) => setFuel(e.target.value)}
        >
          <option value="gasoline">⛽ Essence</option>
          <option value="diesel">🛢️ Diesel</option>
          <option value="hybrid">🔋 Hybride</option>
          <option value="electric">⚡ Électrique</option>
          <option value="lpg">🟢 GPL</option>
        </select>
        <button
          className="topbar-btn"
          onClick={() => onOpenReport({ make, model, year, engine, fuel })}
        >
          <FileText size={15} /> Rapport de cette voiture
        </button>
      </div>
      {activeVin && (
        <div style={{ fontSize: '0.75rem', color: 'var(--text3)', marginTop: 8, lineHeight: 1.5 }}>
          {activeVehicle?.profileAt
            ? <>Fiche de cette voiture gardée pour le VIN <span className="mono">{activeVin}</span> (mise à jour le {fmtDate(activeVehicle.profileAt)}).</>
            : <>« Enregistrer Véhicule » garde la fiche de cette voiture pour le VIN <span className="mono">{activeVin}</span>.</>}
          {' '}Quand le boîtier relit ce VIN au branchement (ou qu’il est saisi ici), marque, modèle, année, motorisation,
          boîte, puissance, couple, pneu et rapports reviennent tout seuls : rien à retaper. Le nom du client reste sur cet appareil.
        </div>
      )}
    </div>
  );
}
