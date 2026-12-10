import { useState } from 'react';

/** Light or dark. The choice is kept in this browser; with no choice we follow the system. */
export type Theme = 'light' | 'dark';
const KEY = 'drippy-theme';

export function currentTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(KEY, next);
    applyTheme(next);
    setTheme(next);
  }
  return { theme, toggle };
}
