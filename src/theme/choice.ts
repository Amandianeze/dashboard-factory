/**
 * Which theme and density a visitor gets, and where the pick is saved. ThemeProvider uses it in the
 * app, and applyTheme.ts before the first paint (both must agree, so the rule is only here).
 */
import { DENSITIES, THEMES, type DensityName, type ThemeName } from './generated/themes';

/** Theme names as the picker shows them. */
export const THEME_LABELS: Record<ThemeName, string> = {
  light: 'Light',
  dark: 'Dark',
  hc: 'High contrast',
};

const STORAGE_KEY = 'factory.theme';

// Storage can throw (private windows, blocked site data); the picker then lasts for the visit.
function stored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
export function store(theme: ThemeName | null) {
  try {
    if (theme) window.localStorage.setItem(STORAGE_KEY, theme);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Not saved; the choice still applies until reload.
  }
}

const fromList = <T extends string>(list: readonly T[], v: string | null): T | undefined =>
  list.find((x) => x === v);

export function systemTheme(): ThemeName {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  if (window.matchMedia('(prefers-contrast: more)').matches) return 'hc';
  if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

export interface ThemeChoice {
  theme: ThemeName;
  density: DensityName;
  /** Picked in the URL or the app, not taken from the system. */
  explicit: boolean;
}

export function initial(): ThemeChoice {
  if (typeof window === 'undefined')
    return { theme: 'light', density: 'comfortable', explicit: false };
  const params = new URLSearchParams(window.location.search);
  const theme = fromList(THEMES, params.get('theme')) ?? fromList(THEMES, stored());
  const density = fromList(DENSITIES, params.get('density')) ?? 'comfortable';
  return { theme: theme ?? systemTheme(), density, explicit: !!theme };
}

/** Switches the generated CSS variables (tokens.css). */
export function applyToPage({ theme, density }: Pick<ThemeChoice, 'theme' | 'density'>) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.density = density;
}
