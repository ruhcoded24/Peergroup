export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'peergroup-theme-preference';

export interface ThemeOptionMeta {
  id: ThemePreference;
  label: string;
  shortLabel: string;
  description: string;
}

export const THEME_OPTIONS: readonly ThemeOptionMeta[] = [
  {
    id: 'light',
    label: 'Light mode',
    shortLabel: 'Light',
    description: 'Clean white and soft-gray surfaces with navy text',
  },
  {
    id: 'dark',
    label: 'Dark mode',
    shortLabel: 'Dark',
    description: 'Deep navy surfaces with cyan accents',
  },
  {
    id: 'system',
    label: 'System default',
    shortLabel: 'System',
    description: 'Matches your device appearance automatically',
  },
] as const;

export function parseStoredThemePreference(
  raw: string | null | undefined,
  fallback: ThemePreference = 'dark'
): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return fallback;
}

export function resolveThemePreference(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'system') {
    return systemPrefersDark ? 'dark' : 'light';
  }
  return preference;
}

export function getThemeMetaColor(resolved: ResolvedTheme): string {
  return resolved === 'dark' ? '#030712' : '#F4F7FB';
}
