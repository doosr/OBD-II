import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Save } from 'lucide-react';
import { apiFetch } from '../api';

export default function VehicleSection({
  brands,
  activeVehicle,
  onVehicleSaved,
  onOpenReport,
  notify
}) {
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [engine, setEngine] = useState('');
  const [fuel, setFuel] = useState('gasoline');

  useEffect(() => {
    if (!activeVehicle) return;
    if (activeVehicle.make) setMake(activeVehicle.make);
    if (activeVehicle.model) setModel(activeVehicle.model);
    if (activeVehicle.year) setYear(String(activeVehicle.year));
    if (activeVehicle.engine) setEngine(activeVehicle.engine);
    if (activeVehicle.fuel) setFuel(activeVehicle.fuel);
  }, [activeVehicle]);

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

  async function handleSave() {
    try {
      const json = await apiFetch('/api/obd/vehicle', {
        method: 'POST',
        body: JSON.stringify({ make, model, year, engine, fuel })
      });
      onVehicleSaved(json.data);
      notify('Véhicule enregistré ✓', 'ok');
    } catch (e) {
      notify(e.message || 'Erreur enregistrement véhicule', 'error');
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">🚗 Sélection du Véhicule</div>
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
          <input
            className="field-control"
            value={engine}
            onChange={(e) => setEngine(e.target.value)}
            placeholder="1.5T / 2.0 HDi…"
          />
        </div>
      </div>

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
    </div>
  );
}
