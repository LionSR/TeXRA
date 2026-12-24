/** A host theme kind, as a host reports it to its webviews. */
export type Theme = 'dark' | 'light' | 'high-contrast' | 'high-contrast-light';

/** Theme kinds as reported by the Electron desktop host. */
export const DESKTOP_THEME_KIND = Object.freeze({
  DARK: 'dark',
  LIGHT: 'light',
  HIGH_CONTRAST: 'high-contrast',
  HIGH_CONTRAST_LIGHT: 'high-contrast-light',
} as const satisfies Record<string, Theme>);
