export const SECTION_ROUTES = {
  dashboard: '/dashboard',
  gauges: '/capteurs',
  charts: '/graphiques',
  performance: '/moteur',
  twin: '/jumeau',
  map: '/carte',
  dtc: '/dtc',
  systems: '/moniteurs',
  history: '/historique',
  reports: '/rapports',
  vehicle: '/vehicule',
  vin: '/vin',
  catalogue: '/catalogue',
  controls: '/controles'
};

const PATH_TO_SECTION = {
  '/': 'dashboard',
  '/dashboard': 'dashboard',
  '/capteurs': 'gauges',
  '/gauges': 'gauges',
  '/graphiques': 'charts',
  '/charts': 'charts',
  '/moteur': 'performance',
  '/performance': 'performance',
  '/jumeau': 'twin',
  '/twin': 'twin',
  '/carte': 'map',
  '/map': 'map',
  '/dtc': 'dtc',
  '/moniteurs': 'systems',
  '/systems': 'systems',
  '/historique': 'history',
  '/history': 'history',
  '/rapports': 'reports',
  '/reports': 'reports',
  '/vehicule': 'vehicle',
  '/vehicle': 'vehicle',
  '/vin': 'vin',
  '/catalogue': 'catalogue',
  '/controles': 'controls',
  '/controls': 'controls'
};

export function parseLocation(pathname = window.location.pathname, search = window.location.search) {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search || '');

  // Support /vin/<VIN>
  if (cleanPath.startsWith('/vin/')) {
    const vinFromPath = decodeURIComponent(cleanPath.slice(5)).toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, '');
    return {
      section: 'vin',
      vinCode: vinFromPath || params.get('code') || '',
      reportParams: null
    };
  }

  const section = PATH_TO_SECTION[cleanPath] || 'dashboard';
  let reportParams = null;
  if (section === 'reports') {
    const vin = params.get('vin') || '';
    const make = params.get('make') || '';
    const model = params.get('model') || '';
    const year = params.get('year') || '';
    const engine = params.get('engine') || '';
    const fuel = params.get('fuel') || '';
    if (vin || make) {
      reportParams = { vin, make, model, year, engine, fuel };
    }
  }

  return {
    section,
    vinCode: section === 'vin' ? (params.get('code') || '') : '',
    reportParams
  };
}

export function buildPath(section, queryParams = null) {
  const basePath = SECTION_ROUTES[section] || '/dashboard';
  if (!queryParams) return basePath;
  const qs = new URLSearchParams();
  Object.entries(queryParams).forEach(([k, v]) => {
    if (v && k !== '_ts') qs.set(k, v);
  });
  const str = qs.toString();
  return str ? `${basePath}?${str}` : basePath;
}
