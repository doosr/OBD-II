import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Scène du jumeau numérique : plateau de diagnostic, carrosserie (lissée par sections),
// roues, compartiment moteur, ligne d'échappement, habitacle, réseau CAN.
// Repère : x vers l'avant, y vers le haut, z vers la droite (conducteur à gauche, z < 0).
// Chaque pièce porte un identifiant (lib/dtcLocation.js PARTS) : c'est elle qui s'allume
// quand un code défaut la désigne.

export const WHEEL_R = 0.33;
export const AXLE_F = 1.32;
export const AXLE_R = -1.3;
export const TRACK = 0.78;
export const HOME_TARGET = new THREE.Vector3(0.1, 0.6, 0);
export const VIEWS = {
  iso: [3.75, 2.35, 4.25],
  side: [0.1, 1.2, 5.9],
  top: [0.1, 8.1, 0.02],
  front: [6.6, 1.45, 0.02],
  rear: [-6.6, 1.65, 0.02]
};

const FLOOR_Y = 0.27;
const ARCH_R = 0.47;
const FIRING = { 3: [1, 2, 3], 4: [1, 3, 4, 2], 5: [1, 2, 4, 5, 3], 6: [1, 5, 3, 6, 2, 4], 8: [1, 8, 4, 3, 6, 5, 7, 2] };

// ── Silhouette : courbes monotones (pas de bosse entre deux points) ──
function monotone(points) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const n = xs.length;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

const TOP = monotone([[-2.24, 0.6], [-2.2, 0.84], [-2.1, 0.97], [-1.92, 1.03], [-1.66, 1.1], [-1.4, 1.29], [-1.05, 1.42],
  [-0.45, 1.47], [0.05, 1.44], [0.48, 1.23], [0.92, 1.0], [1.4, 0.95], [1.85, 0.89], [2.12, 0.81], [2.23, 0.68], [2.27, 0.52]]);
const BOTTOM = monotone([[-2.24, 0.47], [-2.16, 0.33], [-1.98, FLOOR_Y], [1.98, FLOOR_Y], [2.18, 0.32], [2.27, 0.45]]);
const HALF = monotone([[-2.24, 0.64], [-2.16, 0.82], [-1.95, 0.885], [0, 0.9], [1.95, 0.885], [2.16, 0.82], [2.27, 0.62]]);
const BELT = monotone([[-2.24, 1.02], [-1.9, 1.05], [0, 1.0], [0.93, 0.975], [2.27, 0.9]]);

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
function archTop(x) {
  for (const wx of [AXLE_F, AXLE_R]) {
    const dx = x - wx;
    if (Math.abs(dx) < ARCH_R) return FLOOR_Y + Math.sqrt(ARCH_R * ARCH_R - dx * dx);
  }
  return -Infinity;
}

// Section : super-ellipse (n = 4,6) en coordonnées polaires, points bien répartis sur les flancs
const SE_N = 4.6;
function superAt(th) {
  const co = Math.cos(th);
  const si = Math.sin(th);
  const r = Math.pow(Math.pow(Math.abs(co), SE_N) + Math.pow(Math.abs(si), SE_N), -1 / SE_N);
  return [r * co, r * si];
}
function thForCy(cy) {
  let lo = 0;
  let hi = Math.PI / 2;
  for (let i = 0; i < 28; i++) { const m = (lo + hi) / 2; if (superAt(m)[1] < cy) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// Rangées de points calées sur le bas des vitres (ceinture) et sur le haut (début du toit) :
// la limite peinture / verre suit les arêtes du maillage, sans dents de scie
const NR = 112;
const ROW = (Math.PI * 2) / NR;
const PHI_B = 6 * ROW;
const PHI_R = 12 * ROW;
const CY_ROOF = 0.88;
const GLASS_LIFT = 0.035;
const warpCache = new Map();
function warpParams(x) {
  let w = warpCache.get(x);
  if (!w) {
    const yb = BOTTOM(x);
    const yt = TOP(x);
    const cyB = Math.min(0.985, Math.max(0.05, (2 * (BELT(x) + GLASS_LIFT - yb)) / (yt - yb) - 1));
    const thB = thForCy(cyB);
    const thR = Math.min(Math.PI / 2 - 0.04, Math.max(thForCy(CY_ROOF), thB + 0.06));
    w = [thB, thR];
    warpCache.set(x, w);
  }
  return w;
}
function warpAngle(x, phi) {
  const half = (p) => {
    const [thB, thR] = warpParams(x);
    if (p <= PHI_B) return (p / PHI_B) * thB;
    if (p <= PHI_R) return thB + ((p - PHI_B) / (PHI_R - PHI_B)) * (thR - thB);
    return thR + ((p - PHI_R) / (Math.PI / 2 - PHI_R)) * (Math.PI / 2 - thR);
  };
  const p = ((phi % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  if (p <= Math.PI / 2) return half(p);
  if (p <= Math.PI) return Math.PI - half(Math.PI - p);
  return p;
}

// Point de la section de carrosserie à l'abscisse x, angle nominal phi (0 = flanc droit, π/2 = toit)
function sectionPoint(x, phi) {
  const yb = BOTTOM(x);
  const yt = TOP(x);
  const hw = HALF(x);
  const belt = BELT(x);
  const [cx, cy] = superAt(warpAngle(x, phi));
  let y = yb + ((cy + 1) / 2) * (yt - yb);
  let w = hw;
  // Vitrage rentré, qui s'installe progressivement (pas de pli au pied du pare-brise et de la lunette)
  const gh = smooth(0.02, 0.18, yt - belt);
  if (gh > 0 && y > belt) w = hw * (1 - 0.3 * gh * Math.pow(Math.min(1, (y - belt) / Math.max(0.02, yt - belt)), 0.85));
  const arch = archTop(x);
  if (arch > -Infinity) y += smooth(0.5, 0.7, Math.abs(cx)) * Math.max(0, arch - y);   // passages de roue
  // Verre : vitres latérales, pare-brise et lunette ; toit et montant central en peinture
  const glass = y > belt + GLASS_LIFT - 0.001 && x > -1.66 && x < 0.92 && Math.abs(x + 0.375) > 0.04
    && !(x > -1.1 && x < 0.43 && cy > CY_ROOF + 0.001);
  return { y, z: cx * w, glass };
}

const X0 = -2.24;
const X1 = 2.27;
function bodyGeometry() {
  const NS = 170;
  const pos = [];
  const idx = [];
  const glassIdx = [];
  for (let s = 0; s <= NS; s++) {
    const x = X0 + ((X1 - X0) * s) / NS;
    for (let k = 0; k < NR; k++) {
      const p = sectionPoint(x, k * ROW);
      pos.push(x, p.y, p.z);
    }
  }
  for (let s = 0; s < NS; s++) {
    const xc = X0 + ((X1 - X0) * (s + 0.5)) / NS;
    for (let k = 0; k < NR; k++) {
      const a = s * NR + k;
      const b = s * NR + ((k + 1) % NR);
      const c = (s + 1) * NR + k;
      const d = (s + 1) * NR + ((k + 1) % NR);
      (sectionPoint(xc, (k + 0.5) * ROW).glass ? glassIdx : idx).push(a, c, b, b, c, d);
    }
  }
  [0, NS].forEach((s) => {
    const x = X0 + ((X1 - X0) * s) / NS;
    const center = pos.length / 3;
    pos.push(x, (BOTTOM(x) + TOP(x)) / 2, 0);
    for (let k = 0; k < NR; k++) {
      const a = s * NR + k;
      const b = s * NR + ((k + 1) % NR);
      if (s === 0) idx.push(center, a, b);
      else idx.push(center, b, a);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx.concat(glassIdx));
  g.addGroup(0, idx.length, 0);
  g.addGroup(idx.length, glassIdx.length, 1);
  g.computeVertexNormals();
  return g;
}

// Lignes de construction (mode rayons X) : sections et lignes de caisse, façon plan technique
function bodyLines() {
  const pts = [];
  const ring = (x) => {
    const r = [];
    for (let k = 0; k <= 72; k++) { const p = sectionPoint(x, (k / 72) * Math.PI * 2); r.push(new THREE.Vector3(x, p.y, p.z)); }
    return r;
  };
  [-1.95, -1.4, -0.85, -0.3, 0.25, 0.8, 1.35, 1.9].forEach((x) => {
    const r = ring(x);
    for (let i = 0; i < r.length - 1; i++) pts.push(r[i], r[i + 1]);
  });
  [0.3, Math.PI / 2, Math.PI - 0.3, -0.25, Math.PI + 0.25].forEach((th) => {
    let prev = null;
    for (let i = 0; i <= 90; i++) {
      const x = X0 + 0.02 + ((X1 - X0 - 0.04) * i) / 90;
      const p = sectionPoint(x, th);
      const v = new THREE.Vector3(x, p.y, p.z);
      if (prev) pts.push(prev, v);
      prev = v;
    }
  });
  return new THREE.BufferGeometry().setFromPoints(pts);
}

// Hologramme : bords lumineux (Fresnel), fines lignes de balayage, bande de scan qui parcourt la voiture
export function xrayMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color('#38d8ff') }, uScan: { value: -3 }, uOpacity: { value: 1 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uScan; uniform float uOpacity;
      varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 v = normalize(cameraPosition - vW);
        float f = 1.0 - abs(dot(normalize(vN), v));
        float rim = pow(f, 2.4);
        float lines = smoothstep(0.85, 1.0, sin(vW.y * 110.0) * 0.5 + 0.5);
        float band = exp(-pow((vW.x - uScan) * 7.0, 2.0));
        float a = (0.03 + rim * 0.75 + lines * 0.05 + band * 0.22) * uOpacity;
        vec3 c = uColor * (0.5 + rim * 1.3) + vec3(0.7, 0.95, 1.0) * band * 0.9;
        gl_FragColor = vec4(c, a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });
}

function canvasTexture(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Tiret lumineux qui défile le long d'un tuyau (gaz, liquide, données)
function flowTexture(repeat) {
  const t = canvasTexture(128, 8, (ctx, w, h) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.15)');
    g.addColorStop(0.8, 'rgba(255,255,255,1)');
    g.addColorStop(0.86, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, false);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(repeat, 1);
  return t;
}

export function textSprite(text, { color = '#bfefff', scale = 0.08, weight = 700 } = {}) {
  const tex = canvasTexture(128, 128, (ctx) => {
    ctx.font = `${weight} 80px Inter, Arial, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 68);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(scale, scale, 1);
  return s;
}

// Écran du combiné : rapport, vitesse et barre de régime (redessiné quand les valeurs changent)
function clusterScreen() {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 128;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  let last = '';
  const draw = ({ gear = '—', speed = '—', rpm = 0 } = {}) => {
    const key = `${gear}|${speed}|${Math.round(rpm / 100)}`;
    if (key === last) return;
    last = key;
    const ctx = canvas.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#04121f');
    g.addColorStop(1, '#020812');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 320, 128);
    ctx.strokeStyle = 'rgba(0,229,255,0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 316, 124);
    ctx.fillStyle = '#00e5ff';
    ctx.font = '800 64px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(gear), 70, 62);
    ctx.fillStyle = '#e6f7ff';
    ctx.font = '700 44px Inter, Arial, sans-serif';
    ctx.fillText(String(speed), 215, 52);
    ctx.fillStyle = '#7fa8c4';
    ctx.font = '600 18px Inter, Arial, sans-serif';
    ctx.fillText('km/h', 215, 88);
    const f = Math.min(1, Math.max(0, rpm / 7000));
    ctx.fillStyle = 'rgba(0,229,255,0.15)';
    ctx.fillRect(140, 106, 160, 8);
    ctx.fillStyle = rpm > 6000 ? '#ff1744' : rpm > 4500 ? '#ff9100' : '#00e5ff';
    ctx.fillRect(140, 106, 160 * f, 8);
    tex.needsUpdate = true;
  };
  draw();
  return { tex, draw };
}

// ── Construction ──
export function buildScene({ cyl = 4, banks = 1, autoBox = false, showDpf = false, showHv = false, gearsTotal = 5 } = {}) {
  const scene = new THREE.Scene();
  scene.background = canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h * 0.42, 10, w / 2, h * 0.5, w * 0.75);
    g.addColorStop(0, '#16294a');
    g.addColorStop(0.55, '#0a1426');
    g.addColorStop(1, '#04070d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  scene.fog = new THREE.Fog('#05080f', 10, 22);

  const parts = {};
  const pickables = [];
  const anim = { spins: [], shafts: [], coils: [], flows: [], fan: null, engine: null, lever: null, gearbox: null, cluster: null, platform: null };

  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.45, ...o });
  const reg = (part, mesh) => {
    mesh.castShadow = true;
    if (!part) return mesh;
    (parts[part] ||= { meshes: [], anchor: new THREE.Vector3() }).meshes.push(mesh);
    mesh.userData.part = part;
    mesh.userData.base = mesh.material.color.clone();
    mesh.userData.baseEmissive = mesh.material.emissive.clone();
    mesh.userData.baseIntensity = mesh.material.emissiveIntensity;
    pickables.push(mesh);
    return mesh;
  };
  const add = (parent, part, geo, material, p, r) => {
    const m = new THREE.Mesh(geo, material);
    if (p) m.position.set(...p);
    if (r) m.rotation.set(...r);
    parent.add(m);
    return reg(part, m);
  };
  const rbox = (parent, part, s, p, color, o, r, rad = 0.025) => add(parent, part, new RoundedBoxGeometry(s[0], s[1], s[2], 3, Math.min(rad, Math.min(...s) / 2.2)), mat(color, o), p, r);
  const cylinder = (parent, part, r1, r2, h, p, color, ax = 'y', o, seg = 24) => {
    const rot = ax === 'x' ? [0, 0, Math.PI / 2] : ax === 'z' ? [Math.PI / 2, 0, 0] : null;
    return add(parent, part, new THREE.CylinderGeometry(r1, r2, h, seg), mat(color, o), p, rot);
  };
  const pipe = (parent, part, points, radius, color, o, seg = 60) => add(parent, part,
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q))), seg, radius, 10), mat(color, o));
  const flowPipe = (part, points, radius, base, glow, repeat, speed) => {
    const tex = flowTexture(repeat);
    const m = pipe(car, part, points, radius, base, { emissive: glow, emissiveMap: tex, emissiveIntensity: 0, roughness: 0.4, metalness: 0.3 });
    anim.flows.push({ mesh: m, tex, speed, glowIntensity: 2.2 });
    return m;
  };
  const led = (parent, part, p, color = '#00e676') => add(parent, part, new THREE.SphereGeometry(0.012, 10, 8), mat(color, { emissive: color, emissiveIntensity: 3 }), p);

  // ── Éclairage et plateau ──
  scene.add(new THREE.HemisphereLight('#bcd8ff', '#0b1220', 0.55));
  const key = new THREE.DirectionalLight('#ffffff', 1.8);
  key.position.set(3.5, 7, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 1, far: 18 });
  key.shadow.radius = 4;
  key.shadow.bias = -0.0005;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#58d6ff', 1.1);
  rim.position.set(-5, 3, -4);
  scene.add(rim);

  const platform = new THREE.Group();
  scene.add(platform);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3.6, 96), new THREE.MeshStandardMaterial({
    color: '#0b1424', metalness: 0.75, roughness: 0.38,
    map: canvasTexture(512, 512, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, '#5a6e8f');
      g.addColorStop(0.7, '#2a3850');
      g.addColorStop(0.97, '#3a5a80');
      g.addColorStop(1, '#0a1220');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(120,200,255,0.10)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 16; i++) {
        ctx.beginPath(); ctx.moveTo((i * w) / 16, 0); ctx.lineTo((i * w) / 16, h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, (i * h) / 16); ctx.lineTo(w, (i * h) / 16); ctx.stroke();
      }
    })
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  platform.add(floor);
  const additive = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const ringA = new THREE.Mesh(new THREE.RingGeometry(3.08, 3.12, 160), additive('#00e5ff', 0.7));
  const ringB = new THREE.Mesh(new THREE.RingGeometry(3.5, 3.52, 160), additive('#00e5ff', 0.3));
  [ringA, ringB].forEach((r) => { r.rotation.x = -Math.PI / 2; r.position.y = 0.004; platform.add(r); });
  const ticks = [];
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    const r1 = 3.2;
    const r2 = i % 10 === 0 ? 3.42 : 3.3;
    ticks.push(new THREE.Vector3(Math.cos(a) * r1, 0.005, Math.sin(a) * r1), new THREE.Vector3(Math.cos(a) * r2, 0.005, Math.sin(a) * r2));
  }
  const tickRing = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ticks),
    new THREE.LineBasicMaterial({ color: '#4fd8ff', transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending }));
  platform.add(tickRing);
  anim.platform = tickRing;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 2.6), new THREE.MeshBasicMaterial({
    map: canvasTexture(256, 256, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(0,200,255,0.55)');
      g.addColorStop(1, 'rgba(0,200,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.006;
  platform.add(glow);

  const car = new THREE.Group();
  scene.add(car);

  // ── Carrosserie ──
  const paint = new THREE.MeshPhysicalMaterial({
    color: '#2b5a8c', metalness: 0.62, roughness: 0.36, clearcoat: 0.45, clearcoatRoughness: 0.16, envMapIntensity: 0.42
  });
  const xray = xrayMaterial();
  const bodyGeo = bodyGeometry();
  const hull = new THREE.Mesh(bodyGeo, xray);
  hull.renderOrder = 10;
  car.add(hull);
  const mirrors = [-0.94, 0.94].map((z) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.08, 0.12, 3, 0.03), xray);
    m.position.set(0.74, 1.06, z);
    m.renderOrder = 10;
    car.add(m);
    return m;
  });
  const lines = new THREE.LineSegments(bodyLines(), new THREE.LineBasicMaterial({
    color: '#3fd2ff', transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  car.add(lines);
  const solidOnly = new THREE.Group();
  car.add(solidOnly);
  const grille = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.16, 0.86, 3, 0.03), mat('#06090f', { roughness: 0.6 }));
  grille.position.set(2.2, 0.47, 0);
  solidOnly.add(grille);
  const paintPlain = paint.clone();
  paintPlain.vertexColors = false;
  // Verre fumé : on devine l'habitacle, reflets nets
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#060b12', metalness: 0, roughness: 0.05, transparent: true, opacity: 0.8, envMapIntensity: 0.8,
    clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false, side: THREE.DoubleSide
  });
  const body = { hull, mirrors, lines, solidOnly, paint, paintPlain, glass, xray };

  // ── Roues ──
  const tireProfile = [[0.232, -0.104], [0.29, -0.112], [0.318, -0.1], [0.331, -0.07], [0.334, 0], [0.331, 0.07], [0.318, 0.1], [0.29, 0.112], [0.232, 0.104]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const wheels = { wheel_FL: [AXLE_F, -TRACK], wheel_FR: [AXLE_F, TRACK], wheel_RL: [AXLE_R, -TRACK], wheel_RR: [AXLE_R, TRACK] };
  Object.entries(wheels).forEach(([id, [x, z]]) => {
    const out = z < 0 ? -1 : 1;
    const g = new THREE.Group();
    g.position.set(x, WHEEL_R, z);
    car.add(g);
    const spin = new THREE.Group();
    g.add(spin);
    const tireGeo = new THREE.LatheGeometry(tireProfile, 56);
    tireGeo.rotateX(Math.PI / 2);
    add(spin, id, tireGeo, mat('#14171d', { roughness: 0.88, metalness: 0.05, side: THREE.DoubleSide }));
    const barrel = new THREE.CylinderGeometry(0.232, 0.232, 0.19, 48, 1, true);
    barrel.rotateX(Math.PI / 2);
    add(spin, id, barrel, mat('#2a303b', { metalness: 0.8, roughness: 0.35, side: THREE.DoubleSide }));
    add(spin, id, new THREE.TorusGeometry(0.222, 0.011, 8, 56), mat('#d7dee8', { metalness: 1, roughness: 0.18 }), [0, 0, out * 0.092]);
    for (let i = 0; i < 5; i++) {
      for (const off of [-0.11, 0.11]) {
        const a = (i * 2 * Math.PI) / 5 + off;
        const sp = add(spin, id, new THREE.BoxGeometry(0.17, 0.024, 0.03), mat('#c9d2de', { metalness: 1, roughness: 0.22 }));
        sp.geometry.translate(0.105, 0, 0);
        sp.rotation.z = a;
        sp.position.z = out * 0.075;
      }
    }
    cylinder(spin, id, 0.055, 0.062, 0.05, [0, 0, out * 0.08], '#20252e', 'z', { metalness: 0.9, roughness: 0.3 });
    add(spin, id, new THREE.TorusGeometry(0.04, 0.005, 8, 32), mat('#00e5ff', { emissive: '#00e5ff', emissiveIntensity: 2.2 }), [0, 0, out * 0.106]);
    cylinder(g, id, 0.175, 0.175, 0.024, [0, 0, -out * 0.03], '#767c87', 'z', { metalness: 0.95, roughness: 0.35 }, 40);
    add(g, id, new THREE.TorusGeometry(0.155, 0.032, 8, 16, 1.0), mat('#1f6fd6', { metalness: 0.4, roughness: 0.35 }), [0, 0, -out * 0.03], [0, 0, Math.PI * 0.35]);
    cylinder(g, id, 0.012, 0.012, 0.06, [-0.02, 0.2, -out * 0.06], '#ffd600', 'y', { emissive: '#ffd600', emissiveIntensity: 0.6 });
    anim.spins.push(spin);
  });
  // Transmissions avant (tournent) et essieu arrière
  const shaft = new THREE.Group();
  shaft.position.set(AXLE_F, WHEEL_R, 0);
  car.add(shaft);
  const sm = mat('#4b5566', { metalness: 0.8, roughness: 0.35 });
  const s1 = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, TRACK * 2 - 0.36, 16), sm);
  s1.rotation.x = Math.PI / 2;
  shaft.add(s1);
  [-0.62, -0.3, 0.6].forEach((zz) => { const j = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), sm); j.position.z = zz; shaft.add(j); });
  anim.shafts.push(shaft);
  const beam = new THREE.Mesh(new RoundedBoxGeometry(0.12, 0.08, TRACK * 2 - 0.3, 2, 0.03), mat('#2e3644'));
  beam.position.set(AXLE_R, WHEEL_R, 0);
  beam.castShadow = true;
  car.add(beam);

  // ── Compartiment moteur ──
  const engine = new THREE.Group();
  engine.position.set(1.52, 0.52, 0.1);
  car.add(engine);
  anim.engine = engine;
  rbox(engine, 'engine', [0.46, 0.34, 0.7], [0, 0, 0], '#465166', { metalness: 0.6, roughness: 0.42 }, null, 0.04);
  rbox(engine, 'engine', [0.4, 0.08, 0.68], [0, 0.21, 0], '#5d6d88', { metalness: 0.65, roughness: 0.35 });
  rbox(engine, 'engine', [0.3, 0.06, 0.62], [0.02, 0.28, 0], '#1b222d', { metalness: 0.5, roughness: 0.5 });
  rbox(engine, 'engine', [0.05, 0.012, 0.36], [0.13, 0.315, 0], '#00e5ff', { emissive: '#00e5ff', emissiveIntensity: 1.6 });
  cylinder(engine, 'engine', 0.1, 0.1, 0.05, [0.2, -0.06, 0.38], '#2a313d', 'z', { metalness: 0.7 });
  // Cylindres : bobine par cylindre, anneau qui s'allume dans l'ordre d'allumage ; plus de 6 : en V
  const perRow = cyl <= 6 ? cyl : Math.ceil(cyl / 2);
  const spacing = 0.6 / perRow;
  const order = FIRING[cyl] || Array.from({ length: cyl }, (_, i) => i + 1);
  for (let i = 0; i < cyl; i++) {
    const row = cyl <= 6 ? 0 : i % 2;
    const idx = cyl <= 6 ? i : Math.floor(i / 2);
    const zz = 0.3 - spacing * (idx + 0.5);
    const xx = cyl <= 6 ? -0.04 : row ? -0.12 : 0.06;
    const id = `cyl${i + 1}`;
    cylinder(engine, id, 0.032, 0.036, 0.09, [xx, 0.35, zz], '#0f141b', 'y', { metalness: 0.3, roughness: 0.55 });
    const ring = add(engine, id, new THREE.TorusGeometry(0.036, 0.008, 8, 28), mat('#3a4558', { emissive: '#7fe8ff', emissiveIntensity: 0 }), [xx, 0.398, zz], [Math.PI / 2, 0, 0]);
    ring.userData.flash = true;
    anim.coils.push({ mesh: ring, slot: order.indexOf(i + 1) / cyl });
    const label = textSprite(String(i + 1), { scale: 0.075 });
    label.position.set(xx, 0.47, zz);
    engine.add(label);
  }
  // Injection : rampe et injecteurs
  cylinder(engine, 'fuel', 0.02, 0.02, 0.64, [-0.17, 0.22, 0], '#c9a227', 'z', { metalness: 0.9, roughness: 0.25 });
  for (let i = 0; i < Math.min(cyl, 6); i++) cylinder(engine, 'fuel', 0.012, 0.012, 0.07, [-0.17, 0.17, 0.3 - (0.6 / Math.min(cyl, 6)) * (i + 0.5)], '#8d7a3a', 'y', { metalness: 0.8 });
  // Admission : collecteur, pipes, boîte à air et conduit
  rbox(engine, 'intake', [0.13, 0.16, 0.58], [-0.31, 0.14, 0.01], '#2f5f9e', { metalness: 0.35, roughness: 0.4 }, null, 0.04);
  for (let i = 0; i < Math.min(cyl, 6); i++) {
    const zz = 0.3 - (0.6 / Math.min(cyl, 6)) * (i + 0.5);
    pipe(engine, 'intake', [[-0.3, 0.2, zz], [-0.25, 0.27, zz], [-0.17, 0.27, zz], [-0.13, 0.2, zz]], 0.022, '#2f5f9e', { metalness: 0.35, roughness: 0.4 }, 12);
  }
  rbox(car, 'intake', [0.26, 0.15, 0.3], [1.88, 0.8, -0.42], '#1d2533', { roughness: 0.6 }, null, 0.04);
  pipe(car, 'intake', [[1.8, 0.82, -0.3], [1.55, 0.86, -0.22], [1.3, 0.74, -0.1], [1.2, 0.66, 0.05]], 0.045, '#232b38', { roughness: 0.65, metalness: 0.2 });
  cylinder(engine, 'alternator', 0.07, 0.07, 0.11, [0.27, -0.08, 0.28], '#9aa4b5', 'z', { metalness: 0.85, roughness: 0.3 });
  cylinder(engine, 'egr', 0.045, 0.045, 0.12, [-0.14, 0.28, 0.41], '#9b7fd1', 'x', { metalness: 0.6 });
  pipe(engine, 'egr', [[-0.08, 0.28, 0.41], [0.12, 0.25, 0.42], [0.25, 0.1, 0.4]], 0.016, '#7d6aa8', { metalness: 0.6 }, 16);

  // Boîte de vitesses (à gauche du moteur) : carter, cloche, calculateur de boîte avec voyant
  const gearbox = new THREE.Group();
  gearbox.position.set(1.48, 0.46, -0.47);
  car.add(gearbox);
  rbox(gearbox, 'gearbox', [0.36, 0.3, 0.28], [0, 0, 0], '#5d6c8a', { metalness: 0.7, roughness: 0.35 }, null, 0.05);
  add(gearbox, 'gearbox', new THREE.CylinderGeometry(0.2, 0.15, 0.12, 32), mat('#5d6c8a', { metalness: 0.7, roughness: 0.35 }), [0, 0.02, 0.19], [Math.PI / 2, 0, 0]);
  rbox(gearbox, 'gearbox', [0.12, 0.03, 0.1], [-0.08, 0.17, -0.02], '#a5b0c2', { metalness: 0.8 });
  led(gearbox, 'gearbox', [-0.03, 0.19, -0.02]);
  anim.gearbox = gearbox;

  // Batterie, radiateur (couleur = température), ventilateur, calculateur moteur, bloc ABS
  rbox(car, 'battery', [0.22, 0.17, 0.28], [1.84, 0.74, -0.52], '#2b2f39', { roughness: 0.6, metalness: 0.2 }, null, 0.02);
  const charge = rbox(car, 'battery', [0.23, 0.02, 0.29], [1.84, 0.835, -0.52], '#00c853', { emissive: '#00c853', emissiveIntensity: 0.9 });
  charge.userData.volt = true;   // bande de charge : couleur selon la tension lue
  cylinder(car, 'battery', 0.016, 0.016, 0.04, [1.84, 0.86, -0.6], '#ff3d3d', 'y', { metalness: 0.8 });
  cylinder(car, 'battery', 0.016, 0.016, 0.04, [1.84, 0.86, -0.44], '#1b1e24', 'y', { metalness: 0.8 });
  const radiator = rbox(car, 'cooling', [0.05, 0.34, 1.15], [2.06, 0.55, 0], '#4f86b8', {
    metalness: 0.7, roughness: 0.4,
    map: canvasTexture(64, 256, (ctx, w, h) => {
      ctx.fillStyle = '#9aa7b8';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#5b6676';
      for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 2);
    })
  }, null, 0.015);
  radiator.userData.thermo = true;
  const fan = new THREE.Group();
  fan.position.set(1.99, 0.55, 0.28);
  car.add(fan);
  add(fan, 'cooling', new THREE.TorusGeometry(0.16, 0.012, 8, 40), mat('#2a313d'), null, [0, Math.PI / 2, 0]);
  for (let i = 0; i < 7; i++) {
    const bl = add(fan, 'cooling', new THREE.BoxGeometry(0.01, 0.13, 0.045), mat('#3d4757', { metalness: 0.5 }));
    bl.geometry.translate(0, 0.07, 0);
    bl.rotation.x = (i * 2 * Math.PI) / 7;
  }
  anim.fan = fan;
  flowPipe('cooling', [[1.74, 0.72, 0.32], [1.86, 0.76, 0.36], [2.0, 0.7, 0.4], [2.04, 0.66, 0.42]], 0.022, '#0e3554', '#29b6f6', 6, 0.6);
  flowPipe('cooling', [[2.04, 0.42, -0.36], [1.94, 0.38, -0.3], [1.8, 0.4, -0.12], [1.74, 0.42, -0.02]], 0.022, '#0e3554', '#29b6f6', 6, 0.6);
  rbox(car, 'ecu', [0.2, 0.045, 0.26], [1.0, 0.86, 0.55], '#a3adbd', { metalness: 0.85, roughness: 0.3 });
  led(car, 'ecu', [0.96, 0.89, 0.62]);
  rbox(car, 'abs', [0.15, 0.12, 0.16], [1.08, 0.74, -0.64], '#7d8aa6', { metalness: 0.8, roughness: 0.3 });
  cylinder(car, 'abs', 0.04, 0.04, 0.08, [1.08, 0.74, -0.53], '#3b4456', 'z', { metalness: 0.6 });
  led(car, 'abs', [1.0, 0.81, -0.64]);
  Object.values(wheels).forEach(([x, z]) => {
    pipe(car, 'abs', [[1.08, 0.7, -0.64], [x > 0 ? x - 0.1 : 0.5, 0.42, z * 0.55], [x, 0.5, z * 0.82]], 0.007, '#9fb0c4', { metalness: 0.9, roughness: 0.3 }, 30);
  });

  // ── Échappement : collecteur → sonde amont → catalyseur → sonde aval → (FAP) → silencieux → sorties ──
  const exhaustPts = (dz) => [[1.78, 0.6, 0.14 + dz], [1.92, 0.42, 0.12 + dz], [1.75, 0.21, 0.08 + dz], [1.2, 0.2, 0.05 + dz],
    [0.3, 0.2, 0.05], [-0.4, 0.2, 0.36], [-1.5, 0.24, 0.45], [-1.98, 0.26, 0.45]];
  flowPipe('exhaust', exhaustPts(0), 0.036, '#5f6570', '#ff8a50', 26, 1.2);
  const muffler = add(car, 'exhaust', new THREE.CapsuleGeometry(0.13, 0.36, 8, 24), mat('#7d838f', { metalness: 0.9, roughness: 0.3 }), [-1.75, 0.26, 0.45], [0, 0, Math.PI / 2]);
  muffler.scale.set(1, 1, 0.68);
  [0.36, 0.54].forEach((zz) => cylinder(car, 'exhaust', 0.032, 0.036, 0.14, [-2.2, 0.27, zz], '#dfe6ee', 'x', { metalness: 1, roughness: 0.15 }));
  add(car, 'cat1', new THREE.CapsuleGeometry(0.085, 0.24, 8, 24), mat('#a9b0ba', { metalness: 0.9, roughness: 0.28 }), [1.05, 0.2, 0.05], [0, 0, Math.PI / 2]);
  cylinder(car, 'o2_11', 0.018, 0.022, 0.12, [1.5, 0.27, 0.08], '#d9b44a', 'y', { metalness: 0.8, emissive: '#ffcc33', emissiveIntensity: 0.3 });
  cylinder(car, 'o2_12', 0.018, 0.022, 0.12, [0.72, 0.27, 0.05], '#d9b44a', 'y', { metalness: 0.8, emissive: '#ffcc33', emissiveIntensity: 0.3 });
  if (banks === 2) {
    flowPipe('exhaust', [[1.78, 0.6, -0.1], [1.9, 0.42, -0.12], [1.6, 0.2, -0.15], [0.4, 0.2, -0.15], [0.3, 0.2, 0.0]], 0.036, '#5f6570', '#ff8a50', 12, 1.2);
    add(car, 'cat2', new THREE.CapsuleGeometry(0.085, 0.24, 8, 24), mat('#a9b0ba', { metalness: 0.9, roughness: 0.28 }), [1.05, 0.2, -0.15], [0, 0, Math.PI / 2]);
    cylinder(car, 'o2_21', 0.018, 0.022, 0.12, [1.5, 0.27, -0.15], '#d9b44a', 'y', { metalness: 0.8, emissive: '#ffcc33', emissiveIntensity: 0.3 });
    cylinder(car, 'o2_22', 0.018, 0.022, 0.12, [0.72, 0.27, -0.15], '#d9b44a', 'y', { metalness: 0.8, emissive: '#ffcc33', emissiveIntensity: 0.3 });
  }
  if (showDpf) add(car, 'dpf', new THREE.CapsuleGeometry(0.1, 0.3, 8, 24), mat('#9a8f80', { metalness: 0.8, roughness: 0.35 }), [0.33, 0.21, 0.05], [0, 0, Math.PI / 2]);

  // Réservoir, canister, conduite de carburant (flux), batterie haute tension (hybride)
  rbox(car, 'tank', [0.55, 0.22, 0.85], [-0.62, 0.36, -0.15], '#2f5a4c', { metalness: 0.3, roughness: 0.5 }, null, 0.06);
  cylinder(car, 'tank', 0.06, 0.06, 0.22, [-1.6, 0.45, -0.5], '#2f5a4c', 'y', { metalness: 0.3 });
  flowPipe('fuel', [[-0.4, 0.33, -0.5], [0.2, 0.29, -0.52], [0.9, 0.3, -0.45], [1.25, 0.45, -0.2], [1.33, 0.72, -0.05]], 0.011, '#3a2c08', '#ffca28', 18, 0.5);
  if (showHv) {
    rbox(car, 'hv', [0.36, 0.24, 0.9], [-1.72, 0.6, 0], '#245e4c', { metalness: 0.4 }, null, 0.04);
    rbox(car, 'hv', [0.37, 0.02, 0.6], [-1.72, 0.73, 0], '#00e676', { emissive: '#00e676', emissiveIntensity: 1.5 });
  }

  // ── Habitacle ──
  const seatMat = () => mat('#1a2131', { roughness: 0.85, metalness: 0.05 });
  const floorPan = new THREE.Mesh(new RoundedBoxGeometry(2.3, 0.03, 1.5, 2, 0.01), mat('#121826', { roughness: 0.9, metalness: 0 }));
  floorPan.position.set(-0.3, 0.33, 0);
  car.add(floorPan);
  [[0.05, -0.37], [0.05, 0.37]].forEach(([x, z]) => {
    rbox(car, null, [0.46, 0.1, 0.44], [x, 0.47, z], '#1a2131', { roughness: 0.85, metalness: 0.05 }, null, 0.04);
    rbox(car, null, [0.1, 0.52, 0.44], [x - 0.24, 0.78, z], '#1a2131', { roughness: 0.85, metalness: 0.05 }, [0, 0, 0.16], 0.04);
    rbox(car, null, [0.08, 0.12, 0.26], [x - 0.3, 1.11, z], '#1a2131', { roughness: 0.85, metalness: 0.05 }, [0, 0, 0.16], 0.03);
  });
  const bench = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.1, 1.24, 2, 0.04), seatMat());
  bench.position.set(-0.85, 0.48, 0);
  const benchBack = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.5, 1.24, 2, 0.04), seatMat());
  benchBack.position.set(-1.12, 0.78, 0);
  benchBack.rotation.z = 0.18;
  car.add(bench, benchBack);

  rbox(car, 'dash', [0.3, 0.2, 1.42], [0.74, 0.86, 0], '#151c2b', { roughness: 0.7, metalness: 0.1 }, null, 0.06);
  const cluster = clusterScreen();
  anim.cluster = cluster;
  add(car, 'dash', new THREE.PlaneGeometry(0.26, 0.104), mat('#000000', { emissive: '#ffffff', emissiveMap: cluster.tex, emissiveIntensity: 1.25, roughness: 0.3, metalness: 0 }), [0.585, 0.94, -0.37], [0, -Math.PI / 2, 0]);
  add(car, 'dash', new THREE.PlaneGeometry(0.22, 0.13), mat('#000000', {
    emissive: '#ffffff', emissiveIntensity: 0.9, roughness: 0.3, metalness: 0,
    emissiveMap: canvasTexture(256, 150, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#062238');
      g.addColorStop(1, '#0a1630');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) ctx.lineTo(20 + i * 5.4, 95 - Math.sin(i / 4) * 22 - i * 0.6);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,229,255,0.25)';
      [24, 64, 104, 144, 184].forEach((x) => ctx.fillRect(x, 118, 28, 18));
    })
  }), [0.6, 0.96, 0.02], [0, -Math.PI / 2, 0.25]);
  const wheelGroup = new THREE.Group();
  wheelGroup.position.set(0.46, 0.93, -0.37);
  wheelGroup.rotation.z = -0.38;
  car.add(wheelGroup);
  add(wheelGroup, 'steering', new THREE.TorusGeometry(0.16, 0.02, 10, 40), mat('#232a38', { roughness: 0.6 }), null, [0, Math.PI / 2, 0]);
  [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3].forEach((a) => {
    const sp = add(wheelGroup, 'steering', new THREE.BoxGeometry(0.012, 0.15, 0.02), mat('#3a4354'));
    sp.geometry.translate(0, 0.075, 0);
    sp.rotation.x = a + Math.PI;
  });
  cylinder(wheelGroup, 'airbag_driver', 0.06, 0.065, 0.05, [0.01, 0, 0], '#39455c', 'x', { roughness: 0.5 });
  cylinder(car, 'steering', 0.022, 0.022, 0.3, [0.62, 0.86, -0.37], '#232a38', 'x');
  rbox(car, 'airbag_pass', [0.08, 0.025, 0.32], [0.76, 0.968, 0.37], '#39455c', { roughness: 0.5 });
  pipe(car, 'airbag_left', [[0.55, 1.2, -0.66], [0.0, 1.36, -0.66], [-0.9, 1.35, -0.66], [-1.3, 1.24, -0.68]], 0.018, '#5a6480', { roughness: 0.6 }, 30);
  pipe(car, 'airbag_right', [[0.55, 1.2, 0.66], [0.0, 1.36, 0.66], [-0.9, 1.35, 0.66], [-1.3, 1.24, 0.68]], 0.018, '#5a6480', { roughness: 0.6 }, 30);
  rbox(car, 'srs', [0.16, 0.05, 0.12], [0.36, 0.41, 0], '#a3adbd', { metalness: 0.8 });
  led(car, 'srs', [0.31, 0.44, 0.05]);
  rbox(car, 'bcm', [0.14, 0.1, 0.18], [0.62, 0.63, -0.6], '#a3adbd', { metalness: 0.8 });
  led(car, 'bcm', [0.55, 0.69, -0.6]);
  [-0.47, -0.37, -0.28].forEach((zz) => rbox(car, 'pedals', [0.03, 0.12, 0.06], [0.7, 0.46, zz], '#8892b0', { metalness: 0.8 }, [0, 0, 0.4], 0.01));

  // Console et levier : grille en H (boîte manuelle) ou P R N D S (automatique)
  rbox(car, null, [0.5, 0.16, 0.2], [0.32, 0.58, 0], '#141a27', { roughness: 0.8, metalness: 0.1 }, null, 0.04);
  const leverBase = new THREE.Vector3(0.24, 0.666, 0);
  const STICK = 0.17;
  const gate = [];
  if (autoBox) {
    gate.push([STICK * Math.sin(0.4), 0], [-STICK * Math.sin(0.4), 0], [-STICK * Math.sin(0.18), 0], [-STICK * Math.sin(0.18), STICK * Math.sin(0.3)]);
    [['P', 0.4], ['R', 0.18], ['N', 0], ['D', -0.18], ['S', -0.4]].forEach(([l, a]) => {
      const s = textSprite(l, { scale: 0.055 });
      s.position.set(leverBase.x + STICK * Math.sin(a), leverBase.y + 0.02, -0.075);
      car.add(s);
    });
  } else {
    const total = Math.max(gearsTotal || 5, 4);
    const cols = Math.ceil(total / 2);
    const xF = STICK * Math.sin(0.4);
    const zOf = (c) => STICK * Math.sin((c - (cols - 1) / 2) * 0.3);
    gate.push([0, zOf(0)], [0, zOf(cols - 1)]);
    for (let c = 0; c < cols; c++) {
      gate.push([xF, zOf(c)], [c * 2 + 2 <= total ? -xF : 0, zOf(c)]);
      const up = textSprite(String(c * 2 + 1), { scale: 0.045 });
      up.position.set(leverBase.x + xF + 0.025, leverBase.y + 0.015, zOf(c));
      car.add(up);
      if (c * 2 + 2 <= total) {
        const dn = textSprite(String(c * 2 + 2), { scale: 0.045 });
        dn.position.set(leverBase.x - xF - 0.025, leverBase.y + 0.015, zOf(c));
        car.add(dn);
      }
    }
  }
  car.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(gate.map(([x, z]) => new THREE.Vector3(leverBase.x + x, leverBase.y + 0.002, z))),
    new THREE.LineBasicMaterial({ color: '#00e5ff', transparent: true, opacity: 0.8 })
  ));
  const pivot = new THREE.Group();
  pivot.position.copy(leverBase);
  car.add(pivot);
  cylinder(pivot, 'gearbox', 0.011, 0.013, STICK - 0.02, [0, (STICK - 0.02) / 2, 0], '#aab4c4', 'y', { metalness: 0.9, roughness: 0.25 });
  add(pivot, 'gearbox', new THREE.SphereGeometry(0.03, 20, 14), mat('#00e5ff', { emissive: '#00e5ff', emissiveIntensity: 1.4, metalness: 0.3 }), [0, STICK, 0]);
  anim.lever = pivot;

  // ── Feux à LED, caméra / radar, radars de recul ──
  [-1, 1].forEach((side) => {
    rbox(car, 'lights_front', [0.05, 0.045, 0.3], [2.15, 0.745, side * 0.56], '#e8f7ff', { emissive: '#e6f7ff', emissiveIntensity: 3.2 }, [0, side * 0.42, 0], 0.015);
    rbox(car, 'lights_rear', [0.05, 0.06, 0.26], [-2.17, 0.84, side * 0.62], '#ff2a3d', { emissive: '#ff1f3a', emissiveIntensity: 1.5 }, [0, -side * 0.45, 0], 0.015);
  });
  rbox(car, 'lights_front', [0.03, 0.016, 0.8], [2.21, 0.69, 0], '#bff3ff', { emissive: '#7fe8ff', emissiveIntensity: 2.4 }, null, 0.006);
  rbox(car, 'lights_rear', [0.03, 0.022, 1.0], [-2.21, 0.86, 0], '#ff2a3d', { emissive: '#ff1f3a', emissiveIntensity: 1.3 }, null, 0.008);
  rbox(car, 'adas', [0.06, 0.05, 0.1], [0.2, 1.36, 0], '#1e2533', { metalness: 0.5 });
  rbox(car, 'adas', [0.03, 0.1, 0.14], [2.25, 0.47, 0], '#1e2533', { metalness: 0.5 });
  led(car, 'adas', [2.27, 0.47, 0], '#00e5ff');
  [-0.55, -0.2, 0.2, 0.55].forEach((zz) => cylinder(car, 'parking', 0.018, 0.018, 0.03, [-2.22, 0.5, zz], '#c0c8d8', 'x', { metalness: 0.8 }));

  // Réseau CAN : paire torsadée orange, les données défilent
  flowPipe('can', [[1.0, 0.88, 0.5], [0.9, 0.72, 0.35], [0.9, 0.72, -0.35], [1.35, 0.66, -0.45], [1.08, 0.76, -0.6],
    [0.62, 0.62, -0.55], [0.45, 0.5, -0.2], [0.36, 0.45, 0], [0.6, 0.8, 0.2]], 0.011, '#4a3410', '#ffb74d', 40, 2.4);

  // Point d'attache de l'étiquette de chaque pièce : haut de la pièce
  scene.updateMatrixWorld(true);
  const tmp = new THREE.Box3();
  Object.values(parts).forEach((p) => {
    const b = new THREE.Box3();
    p.meshes.forEach((m) => b.union(tmp.setFromObject(m)));
    b.getCenter(p.anchor);
    p.anchor.y = b.max.y + 0.03;
  });
  return { scene, car, body, parts, pickables, anim };
}

// Inclinaison du levier : [avant (+) / arrière (−), droite (+) / gauche (−)] en radians
export function leverTarget(live, autoBox) {
  const FWD = 0.4;
  const SIDE = 0.3;
  if (autoBox) {
    const pos = live?.lever || (live?.gear ? 'D' : live?.gearState === 'neutral' ? 'N' : 'D');
    const map = { P: [FWD, 0], R: [FWD * 0.45, 0], N: [0, 0], D: [-FWD * 0.45, 0], S: [-FWD, 0], M: [-FWD * 0.45, SIDE] };
    return map[pos] || [0, 0];
  }
  const g = live?.gear;
  if (!g) return [0, 0];
  const total = Math.max(live?.gearsTotal || 5, g, 4);
  const cols = Math.ceil(total / 2);
  const col = Math.ceil(g / 2) - 1;
  return [(g % 2 === 1 ? 1 : -1) * FWD, (col - (cols - 1) / 2) * SIDE];
}
