/**
 * The TeXRA mark (a falcon's head with the sun above it) as inline SVG, for a
 * surface that shows it at reading size: the welcome page and VS Code's view
 * with no folder open. The head takes its color from `--texra-mark-head`,
 * which the surface sets for its light and dark themes
 * ({@link TEXRA_MARK_HEAD}); the sun is red on both. The artwork is
 * `docs/public/logo.svg`, cropped to its ink, with the eye cut out.
 */
export const TEXRA_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="15 2 66 96" role="img" aria-label="TeXRA"><circle cx="50" cy="20.5" r="18" fill="#C93E24"/><path d="M15.5 98C21 89 24 81 24 69C24 52 36 42 52 42C63 42 71.5 45 76.5 51C80 55.3 81.2 60.2 79.8 66C77.8 61.3 74.3 59.6 71.3 61.3C68.3 63.2 67.6 67 67.6 72C67.6 82 70 91 73.5 98zM58 54.3a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0z" fill="var(--texra-mark-head)" fill-rule="evenodd"/></svg>`;

/** The head's color on a light surface (`logo.svg`) and on a dark one
 *  (`logo-dark.svg`). */
export const TEXRA_MARK_HEAD = Object.freeze({
  light: '#1B3F94',
  dark: '#FBF3DF',
} as const);
