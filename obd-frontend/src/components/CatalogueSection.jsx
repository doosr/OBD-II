import React, { useMemo, useState } from 'react';
import BrandLogo, { BrandInitials } from './BrandLogo';

export default function CatalogueSection({ brands, onSelectBrand }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');

  const categories = useMemo(
    () => [...new Set(brands.map((b) => b.category).filter(Boolean))],
    [brands]
  );

  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return brands.filter((b) => {
      const matchCat = category === 'all' || b.category === category;
      const matchQ =
        !q ||
        (b.name || '').toLowerCase().includes(q) ||
        (b.country || '').toLowerCase().includes(q) ||
        (b.wmi || []).some((w) => w.toLowerCase().includes(q));
      return matchCat && matchQ;
    });
  }, [brands, query, category]);

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">📚 Catalogue — {brands.length} Marques Automobiles</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select
            className="field-control"
            style={{ width: 'auto', padding: '7px 12px' }}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">Toutes catégories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input
            className="field-control"
            style={{ width: 220, padding: '7px 12px' }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="🔍 Marque, pays ou WMI…"
          />
        </div>
      </div>

      <div className="catalogue-grid">
        {filtered.map((b) => {
          const col = b.color || 'var(--cyan)';
          return (
            <button
              key={b.id}
              type="button"
              className="brand-card"
              style={{ '--brand': col }}
              onClick={() => onSelectBrand(b.name)}
              title={`Choisir ${b.name} dans la page Véhicule`}
            >
              {/* Logo du constructeur ; sinon ses initiales dans sa couleur */}
              <BrandLogo make={b.name} size={104} height={64} fallback={<BrandInitials name={b.name} color={col} size={104} height={64} />} />
              <div className="brand-card-name">{b.name}</div>
              <div className="brand-card-country">{b.country}</div>
              <div className="brand-card-meta">
                {b.modelsCount || (b.models || []).length} modèles · {b.category}
              </div>
            </button>
          );
        })}
      </div>
      {!filtered.length && (
        <div style={{ fontSize: '0.84rem', color: 'var(--text3)', padding: '18px 4px' }}>Aucune marque ne correspond.</div>
      )}
    </div>
  );
}
