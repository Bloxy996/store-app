import { useCallback, useEffect, useState } from 'react';

// Light / dark / follow-system theme. The resolved theme is written to
// <html data-theme>, which styles/theme.css keys its light palette off;
// the choice itself persists in localStorage like the accent color.
const THEME_STORAGE_KEY = 'store_theme_mode';
const THEME_MODES = ['system', 'light', 'dark'];
const THEME_CHROME = { dark: '#171717', light: '#ececec' };

function readThemeMode() {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_MODES.includes(v) ? v : 'dark';
  } catch {
    return 'dark';
  }
}

function resolveTheme(mode) {
  if (mode !== 'system') return mode;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(mode) {
  const theme = resolveTheme(mode);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_CHROME[theme]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
}

function useThemeMode() {
  const [mode, setModeState] = useState(readThemeMode);
  useEffect(() => {
    applyTheme(mode);
    if (mode !== 'system' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mode]);
  const setMode = useCallback((next) => {
    setModeState(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Not persisted (private mode); still applies for this session.
    }
  }, []);
  return [mode, setMode];
}

export { THEME_MODES, readThemeMode, applyTheme, useThemeMode };
