# 🚗 Haval Models API

API REST complète pour le catalogue des modèles Haval — anciens & nouveaux, tous carburants.

**Live URL**: `https://haval-models-api.onrender.com`

---

## Endpoints

| Méthode | URL | Description |
|---------|-----|-------------|
| `GET` | `/` | Documentation + liste des endpoints |
| `GET` | `/api/models` | Tous les modèles (filtrable) |
| `GET` | `/api/models/:id` | Détails d'un modèle |
| `GET` | `/api/models/era/:era` | Par génération: `old` / `new` |
| `GET` | `/api/models/fuel/:fuel` | Par carburant: `electric` `hybrid` `essence` `gasoil` |
| `GET` | `/api/stats` | Statistiques globales |
| `GET` | `/api/compare?ids=id1,id2` | Comparer 2–4 modèles |
| `GET` | `/api/search?q=terme` | Recherche full-text |
| `GET` | `/health` | Santé du serveur |

---

## Paramètres de Filtrage

```
GET /api/models?era=new&fuel=electric&sort=range_desc&page=1&limit=10
```

| Paramètre | Valeurs | Description |
|-----------|---------|-------------|
| `era` | `old` `new` `all` | Génération du modèle |
| `fuel` | `electric` `hybrid` `essence` `gasoil` `all` | Type de carburant |
| `search` | texte libre | Recherche dans nom, moteur, tags |
| `min_power` | entier | Puissance minimale (ch) |
| `max_power` | entier | Puissance maximale (ch) |
| `seats` | `5` `7` | Nombre de places |
| `min_range` | entier | Autonomie EV minimale (km) |
| `sort` | `power_asc` `power_desc` `name_asc` `name_desc` `range_desc` | Tri |
| `page` | entier (défaut: 1) | Pagination |
| `limit` | entier (défaut: 50, max: 100) | Résultats par page |

---

## Exemples

```bash
# Tous les modèles électriques
GET /api/models?fuel=electric

# Nouveaux modèles hybrides, triés par puissance
GET /api/models?era=new&fuel=hybrid&sort=power_desc

# Modèles 7 places
GET /api/models?seats=7

# Comparer H6 Gen3 vs Jolion
GET /api/compare?ids=h6-gen3-essence,jolion-essence

# Recherche par texte
GET /api/search?q=PHEV

# Statistiques
GET /api/stats
```

---

## Réponse Exemple

```json
{
  "success": true,
  "total": 4,
  "page": 1,
  "limit": 50,
  "pages": 1,
  "data": [
    {
      "id": "h6-phev",
      "name": "Haval H6 PHEV",
      "era": "new",
      "fuel": "hybrid",
      "years": "2022 – Présent",
      "engine": "1.5T + Batterie 37.1 kWh",
      "power_hp": 321,
      "torque_nm": 530,
      "battery_kwh": 37.1,
      "range_km": 110,
      ...
    }
  ]
}
```

---

## Stack Technique

- **Runtime**: Node.js 18+
- **Framework**: Express 4
- **Sécurité**: Helmet + CORS + Rate Limiting
- **Logging**: Morgan
- **Déploiement**: Render (Frankfurt)

---

## Installation Locale

```bash
cd haval-backend
npm install
npm run dev    # développement avec nodemon
npm start      # production
```

API disponible sur `http://localhost:3000`
