/**
 * The TeXRA mark (a T between braces) as inline SVG, for a surface that
 * shows it at reading size: the welcome page and VS Code's view with no
 * folder open. The braces and the letter take their colours from
 * `--texra-mark-brace` and `--texra-mark-letter`, which the surface sets for
 * its light and dark themes ({@link TEXRA_MARK_COLORS}); the artwork is
 * `docs/public/logo-mark.svg`, cropped to its ink.
 */
export const TEXRA_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="7 7 50 45" role="img" aria-label="TeXRA"><g fill="none" stroke="var(--texra-mark-brace)" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c-5.2 0-8 3.4-8 8.5v5.3c0 3-1.5 4.8-4.7 5.7 3.2.9 4.7 2.7 4.7 5.7v5.3c0 5.1 2.8 8.5 8 8.5"/><path d="M42 10c5.2 0 8 3.4 8 8.5v5.3c0 3 1.5 4.8 4.7 5.7-3.2.9-4.7 2.7-4.7 5.7v5.3c0 5.1-2.8 8.5-8 8.5"/></g><path d="M25 17.5h14v5.6h-4.1V47h-5.8V23.1H25z" fill="var(--texra-mark-letter)"/></svg>`;

/** The mark's colours on a light surface (`logo-mark.svg`) and on a dark one
 *  (`logo-mark-reversed.svg`). */
export const TEXRA_MARK_COLORS = Object.freeze({
  light: Object.freeze({ brace: '#6F387A', letter: '#270939' }),
  dark: Object.freeze({ brace: '#FEF7E2', letter: '#FEF7E2' }),
} as const);
