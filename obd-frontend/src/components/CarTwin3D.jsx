import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildScene, leverTarget, HOME_TARGET, VIEWS } from './twin3d/twinScene';
import { partLabel } from '../lib/dtcLocation';
import { hasNum } from '../lib/pids';

// Jumeau numérique 3D : rendu réaliste (reflets d'environnement, ombres, halo des pièces
// lumineuses), carrosserie en rayons X, peinte ou masquée. Pièce en défaut : rouge (critique)
// ou orange, qui pulse, avec son code relié par un trait. Roues, allumage des cylindres,
// flux (échappement, liquide, carburant, données CAN), levier et combiné suivent les valeurs
// lues ; la boîte s'illumine à chaque changement de rapport.
// Chargé à part (React.lazy) : three.js ne pèse que sur les pages qui montrent le jumeau.

const COLORS = {
  critical: new THREE.Color('#ff1744'),
  warning: new THREE.Color('#ff9100'),
  select: new THREE.Color('#00e5ff'),
  flash: new THREE.Color('#7fe8ff')
};

function tempColor(t) {
  if (!hasNum(t)) return new THREE.Color('#9aa7b8');
  if (t >= 108) return new THREE.Color('#ff1744');
  if (t >= 100) return new THREE.Color('#ff9100');
  return new THREE.Color(t >= 70 ? '#8fb4d8' : '#6f9be8');
}
function voltColor(v) {
  if (!hasNum(v)) return new THREE.Color('#455064');
  if (v < 11.8) return new THREE.Color('#ff1744');
  if (v < 12.4) return new THREE.Color('#ff9100');
  return new THREE.Color('#00e676');
}
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

export default function CarTwin3D({
  faults = {}, selected = null, onSelect, live = {}, cyl = 4, banks = 1, autoBox = false, showDpf = false, showHv = false,
  gearsTotal = 5, compact = false, mode = 'xray', view = 'iso', viewKey = 0, autoRotate = false, height = 460
}) {
  const wrapRef = useRef(null);
  const mountRef = useRef(null);
  const tipRef = useRef(null);
  const markerEls = useRef({});
  const propsRef = useRef({});
  const [glError, setGlError] = useState('');
  propsRef.current = { faults, selected, live, mode, view, viewKey, autoRotate, onSelect, autoBox };

  useEffect(() => {
    const mount = mountRef.current;
    const wrap = wrapRef.current;
    if (!mount || !wrap) return undefined;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setGlError('Affichage 3D impossible : WebGL n’est pas disponible dans ce navigateur.');
      return undefined;
    }
    setGlError('');
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    mount.appendChild(renderer.domElement);

    const { scene, body, parts, pickables, anim } = buildScene({ cyl, banks, autoBox, showDpf, showHv, gearsTotal });
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.75;

    const camera = new THREE.PerspectiveCamera(compact ? 30 : 34, 1, 0.1, 60);
    camera.position.set(...VIEWS.iso);

    // Rendu : anticrénelage multi-échantillons, halo (bloom) sur ce qui brille, tonalité ACES
    const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), compact ? 0.55 : 0.68, 0.5, 1.0);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    // Onde lumineuse à chaque changement de rapport
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.235, 64),
      new THREE.MeshBasicMaterial({ color: '#00e5ff', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    ring.position.copy(anim.gearbox.position).add(new THREE.Vector3(0, 0.32, 0));
    scene.add(ring);

    let controls = null;
    if (!compact) {
      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(HOME_TARGET);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minDistance = 2.2;
      controls.maxDistance = 11;
      controls.maxPolarAngle = Math.PI * 0.62;
      controls.autoRotateSpeed = 0.7;
      controls.update();
    } else {
      camera.lookAt(HOME_TARGET);
    }

    // Taille : suit le conteneur ; vue étroite (téléphone) : angle élargi pour garder la voiture entière
    const resize = () => {
      const w = Math.max(10, wrap.clientWidth);
      const h = Math.max(10, wrap.clientHeight);
      renderer.setSize(w, h);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      camera.aspect = w / h;
      const baseFov = compact ? 30 : 34;
      camera.fov = camera.aspect >= 1.6
        ? baseFov
        : Math.min(80, (2 * Math.atan((Math.tan((baseFov * Math.PI) / 360) * 1.6) / camera.aspect) * 180) / Math.PI);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(wrap);

    // Survol et clic : pièce sous le pointeur
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerMoved = false;
    let pointerIn = false;
    let mouse = { x: 0, y: 0, cx: 0, cy: 0 };
    let hover = null;
    let down = null;
    const pickAt = (cx, cy) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(pickables, false).find((h) => h.object.visible);
      return hit ? hit.object.userData.part : null;
    };
    const el = renderer.domElement;
    const onMove = (e) => {
      const r = el.getBoundingClientRect();
      mouse = { x: e.clientX - r.left, y: e.clientY - r.top, cx: e.clientX, cy: e.clientY };
      pointerMoved = true;
      pointerIn = true;
    };
    const onLeave = () => { pointerIn = false; hover = null; };
    const onDown = (e) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { down = null; return; }
      down = null;
      propsRef.current.onSelect?.(pickAt(e.clientX, e.clientY));
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);

    const v = new THREE.Vector3();
    const focusTarget = HOME_TARGET.clone();
    const state = { selected: undefined, viewKey: propsRef.current.viewKey, mode: null, fly: null };
    let lastNow = performance.now();
    let t = 0;
    let firePhase = 0;
    let orbit = Math.atan2(VIEWS.iso[2], VIEWS.iso[0]);
    let lastGear = propsRef.current.live?.gear ?? null;
    let shiftAt = -10;
    let raf = 0;

    const applyMode = (m) => {
      state.mode = m;
      const xray = m === 'xray';
      const solid = m === 'solid';
      body.hull.visible = xray || solid;
      body.hull.material = solid ? [body.paint, body.glass] : body.xray;
      body.hull.castShadow = solid;
      body.mirrors.forEach((mm) => { mm.visible = xray || solid; mm.material = solid ? body.paintPlain : body.xray; mm.castShadow = solid; });
      body.lines.visible = xray;
      body.solidOnly.visible = solid;
    };

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min((now - lastNow) / 1000, 0.1);
      lastNow = now;
      t += dt;
      if (!visible || document.hidden) return;
      const P = propsRef.current;
      const L = P.live || {};
      if (P.mode !== state.mode) applyMode(P.mode);
      body.xray.uniforms.uScan.value = ((t * 1.15) % 6.2) - 3.1;
      anim.platform.rotation.y += dt * 0.04;

      // Roues et transmissions (ralenties à l'écran au-delà de ~40 km/h pour rester lisibles)
      const speed = hasNum(L.speed) ? Number(L.speed) : 0;
      const w = 14 * (1 - Math.exp(-speed / 40));
      anim.spins.forEach((s) => { s.rotation.z -= w * dt; });
      anim.shafts.forEach((s) => { s.rotation.z -= w * dt; });
      // Moteur : vibration, allumage des cylindres dans l'ordre, flux selon le régime
      const rpm = hasNum(L.rpm) ? Number(L.rpm) : 0;
      const running = rpm > 0;
      const load = Math.min(rpm, 6000) / 6000;
      if (running) firePhase += dt * (0.7 + 2.3 * load);
      anim.engine.position.x = 1.52 + (running ? 0.0025 * Math.sin(t * 95) : 0);
      anim.flows.forEach((f) => {
        const always = f.mesh.userData.part === 'can';
        const on = always || running;
        f.mesh.userData.baseIntensity = on ? f.glowIntensity : 0;
        if (on) f.tex.offset.x -= dt * f.speed * (always ? 1 : 0.6 + 1.6 * load);
      });
      if (hasNum(L.temp) && L.temp >= 97) anim.fan.rotation.x += dt * 16;
      anim.cluster.draw({ gear: L.gearShort || '—', speed: hasNum(L.speed) ? Math.round(L.speed) : '—', rpm });

      // Levier : suit le rapport (grille en H) ou la position lue (P R N D S M)
      const [fwd, side] = leverTarget(L, P.autoBox);
      const k = Math.min(1, dt * 9);
      anim.lever.rotation.z += (-fwd - anim.lever.rotation.z) * k;
      anim.lever.rotation.x += (side - anim.lever.rotation.x) * k;

      // Changement de rapport : onde et boîte illuminée
      const g = L.gear ?? null;
      if (g && lastGear && g !== lastGear) shiftAt = t;
      if (g) lastGear = g;
      const since = t - shiftAt;
      if (since < 1.3) {
        const s = 1 + since * 4.5;
        ring.scale.set(s, s, s);
        ring.material.opacity = 1 - since / 1.3;
        ring.quaternion.copy(camera.quaternion);
      } else ring.material.opacity = 0;

      if (pointerMoved && pointerIn) {
        pointerMoved = false;
        hover = pickAt(mouse.cx, mouse.cy);
        el.style.cursor = hover ? 'pointer' : (compact ? 'pointer' : 'grab');
      }

      // Couleurs : défaut (pulse), choisie, survolée, sinon état lu (température, tension)
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      const coolBase = tempColor(L.temp);
      const battColor = voltColor(L.volt);
      Object.entries(parts).forEach(([id, p]) => {
        const f = P.faults?.[id];
        const isSel = P.selected === id;
        const isHover = hover === id;
        const shiftGlow = id === 'gearbox' && since < 1.3 ? 1 - since / 1.3 : 0;
        p.meshes.forEach((m) => {
          const mm = m.material;
          const base = m.userData.thermo ? coolBase : m.userData.base;
          if (f) {
            const c = COLORS[f.level] || COLORS.warning;
            mm.color.copy(base).lerp(c, 0.8);
            mm.emissive.copy(c);
            mm.emissiveIntensity = (isSel ? 0.7 : 0.3) + 0.95 * pulse;
          } else if (isSel || isHover || shiftGlow > 0) {
            mm.color.copy(base);
            mm.emissive.copy(COLORS.select);
            mm.emissiveIntensity = Math.max(isSel ? 0.9 : isHover ? 0.45 : 0, shiftGlow * 1.8);
          } else {
            mm.color.copy(base);
            if (m.userData.volt) mm.emissive.copy(battColor);
            else if (m.userData.flash) mm.emissive.copy(COLORS.flash);
            else mm.emissive.copy(m.userData.baseEmissive);
            mm.emissiveIntensity = m.userData.baseIntensity;
          }
        });
      });
      // Allumage : l'anneau de chaque bobine s'allume à son tour (1-3-4-2 sur un 4 cylindres)
      anim.coils.forEach(({ mesh, slot }) => {
        const id = mesh.userData.part;
        if (P.faults?.[id] || P.selected === id || hover === id) return;
        const local = (((firePhase - slot) % 1) + 1) % 1;
        mesh.material.emissiveIntensity = running ? 4 * Math.exp(-local * 12) : 0;
      });

      // Caméra : vues prédéfinies, pièce choisie, rotation automatique
      if (P.viewKey !== state.viewKey) {
        state.viewKey = P.viewKey;
        state.fly = { from: camera.position.clone(), to: new THREE.Vector3(...(VIEWS[P.view] || VIEWS.iso)), t: 0 };
        focusTarget.copy(HOME_TARGET);
      }
      if (P.selected !== state.selected) {
        state.selected = P.selected;
        const a = parts[P.selected]?.anchor;
        focusTarget.copy(a ? new THREE.Vector3(a.x, Math.max(0.35, a.y - 0.1), a.z) : HOME_TARGET);
      }
      if (controls) {
        if (state.fly) {
          state.fly.t = Math.min(1, state.fly.t + dt / 0.9);
          camera.position.lerpVectors(state.fly.from, state.fly.to, ease(state.fly.t));
          if (state.fly.t >= 1) state.fly = null;
        }
        controls.autoRotate = Boolean(P.autoRotate) && !state.fly;
        controls.target.lerp(focusTarget, Math.min(1, dt * 4));
        controls.update();
      } else {
        orbit += dt * 0.2;
        camera.position.set(Math.cos(orbit) * 5.6, 2.35, Math.sin(orbit) * 5.6);
        camera.lookAt(HOME_TARGET);
      }

      composer.render(dt);

      // Codes des pièces en défaut : point sur la pièce, étiquette au-dessus reliée par un trait.
      // Deux étiquettes qui se chevauchent : celle du haut monte (de bas en haut de l'image).
      const W = el.clientWidth;
      const H = el.clientHeight;
      const pins = [];
      Object.entries(markerEls.current).forEach(([id, node]) => {
        const a = (parts[id] || parts.engine)?.anchor;
        if (!a) { node.style.display = 'none'; return; }
        v.copy(a).project(camera);
        if (v.z > 1) { node.style.display = 'none'; return; }
        node.style.display = '';
        const line = node.children[1];
        const label = node.children[2];
        if (!node.twinSize && label.offsetWidth > 0) node.twinSize = [label.offsetWidth, label.offsetHeight];
        pins.push({ node, line, label, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, w: node.twinSize?.[0] || 60, h: node.twinSize?.[1] || 20 });
      });
      pins.sort((p, q) => q.y - p.y);
      const placed = [];
      pins.forEach((p) => {
        let bottom = p.y - (compact ? 12 : 22);
        for (let i = 0; i < 12; i++) {
          const hit = placed.find((r) => p.x - p.w / 2 < r.r + 4 && p.x + p.w / 2 > r.l - 4 && bottom > r.t - 3 && bottom - p.h < r.b + 3);
          if (!hit) break;
          bottom = hit.t - 3;
        }
        placed.push({ l: p.x - p.w / 2, r: p.x + p.w / 2, t: bottom - p.h, b: bottom });
        const lift = p.y - bottom;
        p.node.style.transform = `translate(${p.x}px, ${p.y}px)`;
        p.line.style.height = `${lift}px`;
        p.label.style.transform = `translate(-50%, ${-lift}px)`;
      });

      const tip = tipRef.current;
      if (tip) {
        if (hover && pointerIn && !compact) {
          const f = P.faults?.[hover];
          tip.textContent = partLabel(hover) + (f ? ` — ${f.codes.length} code${f.codes.length > 1 ? 's' : ''} défaut` : ' — aucun code');
          tip.style.display = 'block';
          tip.style.transform = `translate(${mouse.x + 14}px, ${mouse.y + 12}px)`;
        } else tip.style.display = 'none';
      }
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      controls?.dispose();
      const seen = new Set();
      const free = (m) => {
        if (!m || seen.has(m)) return;
        seen.add(m);
        Object.values(m).forEach((val) => { if (val && val.isTexture) val.dispose(); });
        m.dispose?.();
      };
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        [].concat(o.material || []).forEach(free);
      });
      [body.paint, body.paintPlain, body.glass, body.xray].forEach(free);
      scene.background?.dispose?.();
      envTex.dispose();
      pmrem.dispose();
      bloom.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      el.remove();
    };
  }, [cyl, banks, autoBox, showDpf, showHv, gearsTotal, compact]);

  const shown = compact ? 1 : 2;
  return (
    <div className={`twin3d${compact ? ' compact' : ''}`} ref={wrapRef} style={{ height }}>
      <div ref={mountRef} className="twin3d-canvas" />
      {glError && <div className="twin3d-error">{glError}</div>}
      <div className="twin3d-overlay">
        {Object.values(faults).map((f) => {
          const text = f.codes.slice(0, shown).map((c) => c.code).join(' · ')
            + (f.codes.length > shown ? ` +${f.codes.length - shown}` : '');
          return (
            <div
              key={`${f.part}|${text}`}
              ref={(n) => { if (n) markerEls.current[f.part] = n; else delete markerEls.current[f.part]; }}
              className={`twin-pin ${f.level}${selected === f.part ? ' sel' : ''}`}
            >
              <span className="twin-pin-dot" />
              <span className="twin-pin-line" />
              <button type="button" className="twin-marker" onClick={() => onSelect?.(f.part)} title={f.label}>{text}</button>
            </div>
          );
        })}
      </div>
      <div ref={tipRef} className="twin-tip" />
    </div>
  );
}
