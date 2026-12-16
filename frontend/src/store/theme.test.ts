import { afterEach, describe, expect, it, vi } from 'vitest';

describe('theme store without usable localStorage', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it('defaults to system theme and keeps working when storage reads/writes throw', async () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    try {
      vi.resetModules();
      const { useThemeStore } = await import('./theme');
      expect(useThemeStore.getState().theme).toBe('system');

      expect(() => useThemeStore.getState().setTheme('dark')).not.toThrow();
      expect(useThemeStore.getState().theme).toBe('dark');
      expect(useThemeStore.getState().resolved).toBe('dark');
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });

  it('imports safely when window.localStorage is missing entirely', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => undefined,
    });
    try {
      vi.resetModules();
      const { useThemeStore } = await import('./theme');
      expect(useThemeStore.getState().theme).toBe('system');
      expect(() => useThemeStore.getState().setTheme('light')).not.toThrow();
      expect(useThemeStore.getState().theme).toBe('light');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
      else delete (window as unknown as Record<string, unknown>).localStorage;
    }
  });
});
