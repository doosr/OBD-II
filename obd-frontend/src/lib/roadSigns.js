// Panneaux routiers dessinés (SVG, formes de la Convention de Vienne, celles de la Tunisie et de la
// France) : triangle rouge de danger, rond d'interdiction, octogone STOP, triangle pointe en bas
// « cédez le passage », carré bleu d'indication. Utilisés sur la carte (marqueurs Leaflet), dans
// les listes « Devant la voiture » et dans le jumeau numérique, à la place des émojis.
// Pictogrammes simplifiés pour rester lisibles à 24–32 px.

const RED = '#d71920';
const BLUE = '#1d5fbf';
const K = '#111';

const tri = (inner) => `<path d="M16 2.6 30.4 28.4H1.6Z" fill="#fff" stroke="${RED}" stroke-width="3" stroke-linejoin="round"/>${inner}`;
const round = (inner) => `<circle cx="16" cy="16" r="13.6" fill="#fff" stroke="${RED}" stroke-width="3.6"/>${inner}`;
const blue = (inner) => `<rect x="2" y="2" width="28" height="28" rx="4.5" fill="${BLUE}" stroke="#fff" stroke-width="1.2"/>${inner}`;
const line = (d, w = 2, c = K) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

const walker = (c, s = 1) => `<g transform="translate(${16 - 16 * s} ${17 - 17 * s}) scale(${s})"><circle cx="17" cy="8.6" r="2.2" fill="${c}"/>${line('M16.2 11.6 14.4 18.2 11.4 25M14.4 18.2 18 21 19.2 26M15.6 12.8 12 16.2M16.4 12.8 20.2 15.6', 2.3, c)}</g>`;

const PICTO = {
  bump: `<path d="M6.8 25.2h2.9Q16 14.4 22.3 25.2h2.9v1.2H6.8Z" fill="${K}"/>`,
  table: `<path d="M6.8 25.2h3.4l2.6-4.6h6.4l2.6 4.6h3.4v1.2H6.8Z" fill="${K}"/>`,
  chicane: line('M13 25.5v-4l6-4v-5', 2.4) + `<path d="M16.4 12.5 19 8.4l2.6 4.1Z" fill="${K}"/>`,
  rail_barrier: line('M9.5 13.5v12M14 13.5v12M18.5 13.5v12M23 13.5v12M8 16.5h16.5M8 21.5h16.5', 1.9),
  rail_nobarrier: `<rect x="7.5" y="17.6" width="12" height="5.6" rx="1" fill="${K}"/><rect x="18.2" y="13.4" width="6.2" height="9.8" rx="1" fill="${K}"/><rect x="9.6" y="14" width="2.6" height="3.8" fill="${K}"/><circle cx="10.8" cy="24.8" r="1.9" fill="${K}"/><circle cx="15.6" cy="24.8" r="1.9" fill="${K}"/><circle cx="21.2" cy="24.8" r="1.9" fill="${K}"/>`,
  curve_right: line('M12.6 25.6v-6.2q0-6 6-6h1.4', 2.8) + `<path d="M19.4 9.4 24.6 13.4l-5.2 4Z" fill="${K}"/>`,
  curve_left: line('M19.4 25.6v-6.2q0-6-6-6H12', 2.8) + `<path d="M12.6 9.4 7.4 13.4l5.2 4Z" fill="${K}"/>`,
  curve: line('M11.5 25.6v-4q0-4 4.5-5.5t4.5-5.5v-1.5', 2.6),
  school: `<circle cx="12.6" cy="11.8" r="2" fill="${K}"/><circle cx="19.8" cy="14.4" r="1.7" fill="${K}"/>${line('M12.6 14.2v6M12.6 20.2l-2 5M12.6 20.2l2 5M12.6 15.6l-2.6 3M12.6 15.6l3.6 1.6', 1.8)}${line('M19.8 16.4v4.8M19.8 21.2l-1.5 4M19.8 21.2l1.5 4M19.8 17.6l-2.6-.4M19.8 17.6l2.4 2', 1.6)}`,
  pedestrians: walker(K, 0.72),
  animals: `<ellipse cx="14.8" cy="19.4" rx="6.4" ry="3" fill="${K}"/><path d="M19.6 18.6 22.6 13.6l2.8 1.1-3 4.6Z" fill="${K}"/>${line('M10.4 21.2v4.4M12.8 21.6v4M17 21.6v4M19.4 21.2v4.4', 1.5)}`,
  slippery: `<path d="M9.6 17.4 11.6 13h8.8l2 4.4V20H9.6Z" fill="${K}"/>${line('M11.4 21.6q2.2 1.6 0 4M20.6 21.6q2.2 1.6 0 4', 1.5)}`,
  rocks: `<path d="M25 26.4V12.2L19.6 26.4Z" fill="${K}"/><circle cx="14.4" cy="13.8" r="1.6" fill="${K}"/><circle cx="12.4" cy="19" r="1.4" fill="${K}"/><circle cx="15.4" cy="22.6" r="1.9" fill="${K}"/>`,
  intersection: line('M16 11v15.4M9.4 18.6h13.2', 3),
  roundabout: `<circle cx="16" cy="19.2" r="5" fill="none" stroke="${K}" stroke-width="2"/><path d="M14.2 12.2 17.4 14.2 14.2 16.2Z M22.8 20.6 21 23.9 19.4 20.6Z M9.4 21.4 11 18.1 12.8 21.2Z" fill="${K}"/>`,
  signals: `<rect x="13.4" y="10.8" width="5.2" height="14" rx="1.6" fill="${K}"/><circle cx="16" cy="13.8" r="1.4" fill="#ef4444"/><circle cx="16" cy="17.8" r="1.4" fill="#f59e0b"/><circle cx="16" cy="21.8" r="1.4" fill="#22c55e"/>`,
  danger: `<rect x="14.6" y="11" width="2.8" height="9.2" rx="1" fill="${K}"/><circle cx="16" cy="23.6" r="1.7" fill="${K}"/>`
};

const STOP = `<path d="M21.7 2.1 29.9 10.3v11.4l-8.2 8.2H10.3l-8.2-8.2V10.3l8.2-8.2Z" fill="${RED}" stroke="#fff" stroke-width="1.4"/><text x="16" y="19.4" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="8.6" fill="#fff">STOP</text>`;
const GIVE_WAY = `<path d="M1.8 3.4h28.4L16 29.4Z" fill="#fff" stroke="${RED}" stroke-width="3" stroke-linejoin="round"/>`;
const CAMERA = blue(`<rect x="7.6" y="12.2" width="16.8" height="10.6" rx="2" fill="#fff"/><circle cx="16" cy="17.5" r="3.3" fill="${BLUE}"/><rect x="10" y="9.6" width="5" height="3.2" rx=".8" fill="#fff"/>`);
const TOLL = blue(`<text x="16" y="19.2" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="6.4" fill="#fff">PÉAGE</text>`);
const CROSSING = blue(`<path d="M16 5.6 27 26H5Z" fill="#fff"/>${walker(K, 0.66)}`);
const CITY = `<rect x="2" y="6" width="28" height="20" rx="2" fill="#fff" stroke="${RED}" stroke-width="2.6"/><path d="M7.5 21.5v-5l3.5-3 3.5 3v5ZM15.5 21.5v-7l4.5-3.5 4.5 3.5v7Z" fill="${K}"/>`;
// Voiture vue de l'arrière : habitacle, vitre, caisse, roues
const car = (cx, c) => `<path d="M${cx - 2.7} 16h5.4l-.8-3.6h-3.8Z" fill="${c}"/><path d="M${cx - 1.9} 15.4h3.8l-.5-2.3h-2.8Z" fill="#fff"/><rect x="${cx - 3.7}" y="15.6" width="7.4" height="4.6" rx="1.2" fill="${c}"/><rect x="${cx - 3.3}" y="19.8" width="1.7" height="2" rx=".4" fill="${c}"/><rect x="${cx + 1.6}" y="19.8" width="1.7" height="2" rx=".4" fill="${c}"/>`;
const NO_OVERTAKING = round(car(11.4, RED) + car(20.6, K));

function limitSign(limit) {
  const t = limit ? String(limit) : '?';
  const fs = t.length > 2 ? 11.2 : 13.6;
  return round(`<text x="16" y="${16 + fs * 0.36}" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="${fs}" fill="${K}">${t}</text>`);
}

// Panneau pour un élément de lib/roadInfo.js : { kind, sub, limit }
function body(kind, sub, limit) {
  switch (kind) {
    case 'stop': return STOP;
    case 'give_way': return GIVE_WAY;
    case 'camera': return CAMERA;
    case 'toll': return TOLL;
    case 'crossing': return CROSSING;
    case 'city': return CITY;
    case 'no_overtaking': return NO_OVERTAKING;
    case 'limit_sign': return limitSign(limit);
    case 'signals': return tri(PICTO.signals);
    case 'roundabout': return tri(PICTO.roundabout);
    case 'school': return tri(PICTO.school);
    case 'rail': return tri(sub === 'nobarrier' ? PICTO.rail_nobarrier : PICTO.rail_barrier);
    case 'bump': return tri(PICTO[sub] || PICTO.bump);
    case 'curve': return tri(sub === 'left' ? PICTO.curve_left : sub === 'right' ? PICTO.curve_right : PICTO.curve);
    case 'hazard': return tri(PICTO[sub] || PICTO.danger);
    default: return tri(PICTO.danger);
  }
}

export function signSvg(kind, { sub = '', limit = null, size = 28, title = '' } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" role="img"${title ? ` aria-label="${title.replace(/"/g, '')}"` : ''}>${body(kind, sub, limit)}</svg>`;
}
