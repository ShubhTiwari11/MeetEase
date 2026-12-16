import { create } from 'zustand';
import { api, refreshSession, setAccessToken } from '@/lib/api';
import type { User } from '@/lib/types';
import { useThemeStore } from './theme';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  user: User | null;
  status: AuthStatus;
  setUser: (user: User) => void;
  bootstrap: () => Promise<void>;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

let bootstrapped = false;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  status: 'loading',

  setUser: (user) => {
    useThemeStore.getState().syncFromPreferences(user.preferences.theme);
    set({ user, status: 'authenticated' });
  },

  bootstrap: async () => {
    if (bootstrapped) return;
    bootstrapped = true;
    try {
      const session = await refreshSession();
      if (session) {
        get().setUser(session.user);
        return;
      }
    } catch {
      // fall through to anonymous
    }
    setAccessToken(null);
    set({ user: null, status: 'anonymous' });
  },

  login: async (email, password) => {
    const result = await api.login({ email, password });
    setAccessToken(result.accessToken);
    get().setUser(result.user);
    return result.user;
  },

  register: async (name, email, password) => {
    const result = await api.register({ name, email, password });
    setAccessToken(result.accessToken);
    get().setUser(result.user);
    return result.user;
  },

  logout: async () => {
    try {
      await api.logout();
    } finally {
      setAccessToken(null);
      set({ user: null, status: 'anonymous' });
    }
  },

  refreshUser: async () => {
    const user = await api.me();
    get().setUser(user);
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('meetease:auth-expired', () => {
    useAuthStore.setState({ user: null, status: 'anonymous' });
  });
}
