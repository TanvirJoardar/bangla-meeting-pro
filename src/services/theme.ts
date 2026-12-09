import { useSyncExternalStore } from 'react';

export type Mode = 'light' | 'dark' | 'system';
export type Accent = 'teal' | 'indigo' | 'violet' | 'rose' | 'sky';
export interface Theme { mode: Mode; accent: Accent }
export const ACCENTS: Record<Accent, string> = { teal: '#0f766e', indigo: '#4338ca', violet: '#6d28d9', rose: '#be123c', sky: '#0369a1' };

const KEY = 'meeting_theme';
const load = (): Theme => {
  try { return { mode: 'system', accent: 'teal', ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { mode: 'system', accent: 'teal' }; }
};
const prefersDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
export const isDark = (t: Theme) => t.mode === 'dark' || (t.mode === 'system' && prefersDark());

function apply(t: Theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', isDark(t));
  root.dataset.accent = t.accent;
}

let state = load();
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
apply(state);
if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { state = { ...state }; apply(state); emit(); });

export function setTheme(p: Partial<Theme>) {
  state = { ...state, ...p };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
  apply(state); emit();
}
export const useTheme = () => useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb); }; }, () => state);
