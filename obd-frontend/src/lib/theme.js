import { useEffect, useState } from 'react';

// Thème de l'interface, gardé sur cet appareil (navigateur) :
//   'system' : suit le réglage clair / sombre du téléphone ou du PC
//   'light'  : fond blanc
//   'dark'   : couleurs d'origine du site (fond bleu nuit, accents cyan)
// index.html applique déjà le choix avant l'affichage (pas d'éclair sombre au chargement).
const KEY = 'obd-theme';
export const THEME_CHOICES = ['system', 'light', 'dark'];

export function getThemeChoice() {
  try {
    const v = localStorage.getItem(KEY);
    return THEME_CHOICES.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

function systemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function applyTheme(choice) {
  document.documentElement.setAttribute('data-theme', choice === 'system' ? systemTheme() : choice);
}

export function useTheme() {
  const [choice, setChoice] = useState(getThemeChoice);

  useEffect(() => {
    applyTheme(choice);
    try { localStorage.setItem(KEY, choice); } catch { /* navigation privée : choix non gardé */ }
    if (choice !== 'system' || !window.matchMedia) return undefined;
    // « Système » : le site change avec le réglage du téléphone / PC, même page ouverte
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [choice]);

  return [choice, setChoice];
}
