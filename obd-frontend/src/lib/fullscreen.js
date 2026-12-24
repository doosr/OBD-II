import { useCallback, useEffect, useRef, useState } from 'react';

// Plein écran d'un élément (jumeau numérique…).
//  - 'api' : plein écran du navigateur (PC, Android) : l'élément occupe tout l'écran, barres du
//            navigateur et de Windows cachées ; Échap (ou le bouton) pour sortir.
//  - 'css' : navigateur sans plein écran pour un élément (iPhone) : l'élément couvre la fenêtre
//            (classe CSS posée par l'appelant) ; Échap ou le bouton pour sortir.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const apiAvailable = () => Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

function exitApi() {
  try {
    const r = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen?.();
    if (r && r.catch) r.catch(() => {});
  } catch (e) { /* déjà sorti */ }
}

export function useFullscreen(ref) {
  const [full, setFull] = useState(false);   // false | 'api' | 'css'
  const fullRef = useRef(full);
  fullRef.current = full;

  // Entrée / sortie du plein écran du navigateur (Échap, touche F11, bouton) : état suivi
  useEffect(() => {
    const onChange = () => {
      const mine = Boolean(ref.current) && fsElement() === ref.current;
      setFull((cur) => (mine ? 'api' : cur === 'api' ? false : cur));
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, [ref]);

  // Plein fenêtre (sans l'API) : Échap pour sortir
  useEffect(() => {
    if (full !== 'css') return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  // Page quittée en plein écran : le navigateur en sort aussi
  useEffect(() => () => {
    if (fullRef.current === 'api') exitApi();
  }, []);

  const toggle = useCallback(async () => {
    const el = ref.current;
    if (!el) return;
    if (fullRef.current === 'api') { exitApi(); return; }
    if (fullRef.current === 'css') { setFull(false); return; }
    if (apiAvailable()) {
      try {
        if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
        else el.webkitRequestFullscreen();
        return;   // l'événement fullscreenchange passe l'état à 'api'
      } catch (e) { /* refusé par le navigateur : plein fenêtre à la place */ }
    }
    setFull('css');
  }, [ref]);

  return [full, toggle];
}
