import { useSyncExternalStore } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const storageKey = 'ocms.theme';
const changeEvent = 'ocms-theme-change';
const darkQuery = '(prefers-color-scheme: dark)';
const transitionClass = 'theme-switching';

export function readThemePreference(): ThemePreference {
  try {
    const value = localStorage.getItem(storageKey);
    if (value === 'system' || value === 'light' || value === 'dark') {
      return value;
    }
  } catch {
    // Storage may be unavailable; keep following the system preference.
  }
  return 'system';
}

export function resolveTheme(
  preference: ThemePreference = readThemePreference(),
): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return window.matchMedia(darkQuery).matches ? 'dark' : 'light';
}

export function applyTheme(preference: ThemePreference) {
  const root = document.documentElement;
  root.classList.add(transitionClass);
  if (preference === 'system') delete root.dataset.theme;
  else root.dataset.theme = preference;
  // Flush the palette before transitions are enabled again.
  void root.offsetWidth;
  requestAnimationFrame(() => root.classList.remove(transitionClass));
  window.dispatchEvent(new Event(changeEvent));
}

export function setThemePreference(preference: ThemePreference) {
  try {
    localStorage.setItem(storageKey, preference);
  } catch {
    // The theme still applies to this page when storage is unavailable.
  }
  applyTheme(preference);
}

export function initTheme() {
  applyTheme(readThemePreference());
}

function subscribeTheme(callback: () => void) {
  const media = window.matchMedia(darkQuery);
  const onMediaChange = () => callback();
  const onThemeChange = () => callback();
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey) applyTheme(readThemePreference());
  };
  media.addEventListener('change', onMediaChange);
  window.addEventListener(changeEvent, onThemeChange);
  window.addEventListener('storage', onStorage);
  return () => {
    media.removeEventListener('change', onMediaChange);
    window.removeEventListener(changeEvent, onThemeChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(
    subscribeTheme,
    readThemePreference,
    () => 'system',
  );
}

export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeTheme, resolveTheme, () => 'light');
}
