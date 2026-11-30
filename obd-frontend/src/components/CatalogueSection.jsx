import React, { useMemo, useState } from 'react';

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

      <div className="gauges-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
        {filtered.map((b) => {
          const col = b.color || 'var(--cyan)';
          return (
            <div
              key={b.id}
              className="gauge-card"
              style={{ cursor: 'pointer', borderColor: `${col}44` }}
              onClick={() => onSelectBrand(b.name)}
            >
              <div className="gauge-label" style={{ color: col }}>{b.name}</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text3)' }}>{b.country}</div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text2)', marginTop: 4 }}>
                {b.modelsCount || (b.models || []).length} modèles · {b.category}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
