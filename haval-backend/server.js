try { require('dotenv').config(); } catch (e) {}

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');

const app = express();
app.set('trust proxy', 1); // Nécessaire derrière le reverse proxy Render (X-Forwarded-For)
const PORT = process.env.PORT || 3000;

// ─── Load Data ────────────────────────────────────────────────────────────────
const MODELS_PATH = path.join(__dirname, 'data', 'models.json');
let modelsData = JSON.parse(fs.readFileSync(MODELS_PATH, 'utf8'));

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(morgan('combined'));
app.use(express.json());

// ─── Rate Limiting ────────────────────────────────────────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes, réessayez dans 15 minutes.' },
});
app.use('/api/', limiter);

// ─── Helper ───────────────────────────────────────────────────────────────────
function filterModels(query) {
  let results = [...modelsData];

  if (query.era && query.era !== 'all') {
    results = results.filter(m => m.era === query.era);
  }
  if (query.fuel && query.fuel !== 'all') {
    results = results.filter(m => m.fuel === query.fuel);
  }
  if (query.search) {
    const q = query.search.toLowerCase();
    results = results.filter(m =>
      m.name.toLowerCase().includes(q) ||
      m.subtitle.toLowerCase().includes(q) ||
      m.engine.toLowerCase().includes(q) ||
      m.tags.some(t => t.toLowerCase().includes(q))
    );
  }
  if (query.min_power) {
    results = results.filter(m => m.power_hp >= parseInt(query.min_power));
  }
  if (query.max_power) {
    results = results.filter(m => m.power_hp <= parseInt(query.max_power));
  }
  if (query.seats) {
    results = results.filter(m => m.seats === parseInt(query.seats));
  }
  if (query.min_range) {
    results = results.filter(m => m.range_km && m.range_km >= parseInt(query.min_range));
  }

  // Sorting
  if (query.sort) {
    switch (query.sort) {
      case 'power_asc':  results.sort((a, b) => a.power_hp - b.power_hp); break;
      case 'power_desc': results.sort((a, b) => b.power_hp - a.power_hp); break;
      case 'name_asc':   results.sort((a, b) => a.name.localeCompare(b.name)); break;
      case 'name_desc':  results.sort((a, b) => b.name.localeCompare(a.name)); break;
      case 'range_desc': results.sort((a, b) => (b.range_km || 0) - (a.range_km || 0)); break;
      default: break;
    }
  }

  // Pagination
  const page  = parseInt(query.page)  || 1;
  const limit = Math.min(parseInt(query.limit) || 50, 100);
  const start = (page - 1) * limit;
  const total = results.length;
  const paged = results.slice(start, start + limit);

  return {
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
    data: paged,
  };
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// Root
app.get('/', (req, res) => {
  res.json({
    name: 'Haval Models API',
    version: '1.0.0',
    description: 'API REST complète pour le catalogue des modèles Haval',
    author: 'OBD Project',
    endpoints: {
      'GET /api/models':          'Liste tous les modèles (filtrable)',
      'GET /api/models/:id':      'Détails d\'un modèle spécifique',
      'GET /api/stats':           'Statistiques globales du catalogue',
      'GET /api/models/era/:era': 'Modèles par génération (old | new)',
      'GET /api/models/fuel/:fuel':'Modèles par carburant (electric | hybrid | essence | gasoil)',
      'GET /api/compare':         'Comparer plusieurs modèles (?ids=id1,id2,id3)',
      'GET /api/search':          'Recherche full-text',
    },
    query_params: {
      era:       'old | new | all',
      fuel:      'electric | hybrid | essence | gasoil | all',
      search:    'Texte libre',
      min_power: 'Puissance minimale (ch)',
      max_power: 'Puissance maximale (ch)',
      seats:     'Nombre de places',
      min_range: 'Autonomie minimale EV (km)',
      sort:      'power_asc | power_desc | name_asc | name_desc | range_desc',
      page:      'Numéro de page (défaut: 1)',
      limit:     'Résultats par page (défaut: 50, max: 100)',
    },
  });
});

// ─── GET /api/models ──────────────────────────────────────────────────────────
app.get('/api/models', (req, res) => {
  try {
    const result = filterModels(req.query);
    res.json({
      success: true,
      ...result,
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ─── GET /api/models/:id ──────────────────────────────────────────────────────
app.get('/api/models/:id', (req, res) => {
  const model = modelsData.find(m => m.id === req.params.id);
  if (!model) {
    return res.status(404).json({ success: false, error: `Modèle '${req.params.id}' introuvable.` });
  }
  res.json({ success: true, data: model });
});

// ─── GET /api/models/era/:era ─────────────────────────────────────────────────
app.get('/api/models/era/:era', (req, res) => {
  const { era } = req.params;
  if (!['old', 'new'].includes(era)) {
    return res.status(400).json({ success: false, error: "Era invalide. Valeurs acceptées: 'old', 'new'" });
  }
  const result = filterModels({ ...req.query, era });
  res.json({ success: true, ...result });
});

// ─── GET /api/models/fuel/:fuel ───────────────────────────────────────────────
app.get('/api/models/fuel/:fuel', (req, res) => {
  const { fuel } = req.params;
  if (!['electric', 'hybrid', 'essence', 'gasoil'].includes(fuel)) {
    return res.status(400).json({
      success: false,
      error: "Carburant invalide. Valeurs acceptées: 'electric', 'hybrid', 'essence', 'gasoil'",
    });
  }
  const result = filterModels({ ...req.query, fuel });
  res.json({ success: true, ...result });
});

// ─── GET /api/stats ───────────────────────────────────────────────────────────
app.get('/api/stats', (req, res) => {
  const total    = modelsData.length;
  const byEra    = { old: 0, new: 0 };
  const byFuel   = { electric: 0, hybrid: 0, essence: 0, gasoil: 0 };
  const bySeats  = {};
  let totalPower = 0;
  let maxPower   = 0;
  let maxRangeEV = 0;

  modelsData.forEach(m => {
    if (byEra[m.era]  !== undefined) byEra[m.era]++;
    if (byFuel[m.fuel] !== undefined) byFuel[m.fuel]++;
    bySeats[m.seats] = (bySeats[m.seats] || 0) + 1;
    totalPower += m.power_hp;
    if (m.power_hp > maxPower) maxPower = m.power_hp;
    if (m.range_km && m.range_km > maxRangeEV) maxRangeEV = m.range_km;
  });

  const electricModels = modelsData.filter(m => m.fuel === 'electric' || m.fuel === 'hybrid');
  const avgBattery = electricModels.filter(m => m.battery_kwh)
    .reduce((sum, m, _, arr) => sum + m.battery_kwh / arr.length, 0);

  res.json({
    success: true,
    data: {
      total,
      by_era: byEra,
      by_fuel: byFuel,
      by_seats: bySeats,
      power: {
        average_hp: Math.round(totalPower / total),
        max_hp: maxPower,
      },
      electric: {
        models_count: byFuel.electric + byFuel.hybrid,
        max_range_km: maxRangeEV,
        avg_battery_kwh: Math.round(avgBattery * 10) / 10,
      },
    },
  });
});

// ─── GET /api/compare ─────────────────────────────────────────────────────────
app.get('/api/compare', (req, res) => {
  const { ids } = req.query;
  if (!ids) {
    return res.status(400).json({ success: false, error: "Paramètre 'ids' requis. Ex: ?ids=h6-gen3-essence,jolion-essence" });
  }

  const idList = ids.split(',').map(id => id.trim()).filter(Boolean);
  if (idList.length < 2) {
    return res.status(400).json({ success: false, error: "Minimum 2 IDs requis pour la comparaison." });
  }
  if (idList.length > 4) {
    return res.status(400).json({ success: false, error: "Maximum 4 modèles comparables à la fois." });
  }

  const models = idList.map(id => {
    const model = modelsData.find(m => m.id === id);
    return model || { id, error: 'Modèle introuvable' };
  });

  res.json({
    success: true,
    count: models.length,
    data: models,
  });
});

// ─── GET /api/search ──────────────────────────────────────────────────────────
app.get('/api/search', (req, res) => {
  const { q } = req.query;
  if (!q || q.trim().length < 2) {
    return res.status(400).json({ success: false, error: "Paramètre 'q' requis (min 2 caractères)." });
  }
  const result = filterModels({ ...req.query, search: q });
  res.json({ success: true, query: q, ...result });
});

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    models_count: modelsData.length,
  });
});

// ─── 404 ──────────────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: `Route '${req.path}' introuvable. Consultez GET / pour la liste des endpoints.`,
  });
});

// ─── Error Handler ────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ success: false, error: 'Erreur interne du serveur.' });
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚗  Haval Models API démarrée`);
  console.log(`📡  Port: ${PORT}`);
  console.log(`🌍  URL: http://localhost:${PORT}`);
  console.log(`📋  Modèles chargés: ${modelsData.length}`);
  console.log(`\nEndpoints disponibles:`);
  console.log(`  GET /`);
  console.log(`  GET /api/models`);
  console.log(`  GET /api/models/:id`);
  console.log(`  GET /api/stats`);
  console.log(`  GET /api/compare?ids=id1,id2`);
  console.log(`  GET /api/search?q=terme`);
  console.log(`  GET /health\n`);
});

module.exports = app;
