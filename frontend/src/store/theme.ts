import { create } from 'zustand';
import type { ThemePreference } from '@/lib/types';

const STORAGE_KEY = 'meetease.theme';

interface ThemeState {
  theme: ThemePreference;
  resolved: 'light' | 'dark';
  setTheme: (theme: ThemePreference) => void;
  syncFromPreferences: (theme: ThemePreference) => void;
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function resolve(theme: ThemePreference): 'light' | 'dark' {
  if (theme === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return theme;
}

function apply(theme: ThemePreference) {
  const resolved = resolve(theme);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.style.colorScheme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#10121B' : '#F8FAFC');
  }
  return resolved;
}

/**
 * localStorage can be absent or throw (SSR, private-mode restrictions, embedded
 * webviews and some jsdom test environments). Theme persistence is a nice-to-
 * have, so never let storage access crash the app on import.
 */
function getStoredItem(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!storage) return null;
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function setStoredItem(key: string, value: string): void {
  try {
    if (typeof window === 'undefined') return;
    const storage = window.localStorage;
    if (!storage) return;
    storage.setItem(key, value);
  } catch {
    // Storage is unavailable (quota/private mode). Keep the in-memory theme.
  }
}

function readStored(): ThemePreference {
  const stored = getStoredItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readStored(),
  resolved: apply(readStored()),
  setTheme: (theme) => {
    setStoredItem(STORAGE_KEY, theme);
    set({ theme, resolved: apply(theme) });
  },
  syncFromPreferences: (theme) => {
    if (theme === get().theme) return;
    get().setTheme(theme);
  },
}));

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = () => {
    const { theme, resolved } = useThemeStore.getState();
    if (theme !== 'system') return;
    const next = apply('system');
    if (next !== resolved) useThemeStore.setState({ resolved: next });
  };
  media.addEventListener?.('change', listener);
}
