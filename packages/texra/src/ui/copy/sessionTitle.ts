import { FACT_SEPARATOR } from '@texra-ai/worldline/schemas';

/**
 * How one title surface spells the product and joins its parts. A terminal
 * tab is a few characters wide and competes with sibling tabs, so it gets the
 * brand mark; a native window title has room for words.
 */
export interface SessionTitleStyle {
  /** Product name as rendered: compact mark or spelled-out name. */
  readonly brand: string;
  /** Placed between the brand and the project name. */
  readonly separator: string;
  /** Placed between the state marker and the brand. */
  readonly markerSeparator: string;
}

// Frozen: the style crosses a module boundary, and `readonly` alone is
// compile-time only. The terminal's own style is the CLI's
// (`terminalTitle.ts`).
export const NATIVE_WINDOW_TITLE: SessionTitleStyle = Object.freeze({
  brand: 'TeXRA',
  separator: FACT_SEPARATOR,
  markerSeparator: FACT_SEPARATOR,
});

/**
 * Format the product title shared by native windows and terminal tabs:
 * `⠋ {T}·proj`. `marker` is how the surface marks the session's state,
 * undefined to leave it unmarked. It leads so it survives tab truncation.
 */
export function formatSessionTitle(
  project: string | undefined,
  marker: string | undefined,
  style: SessionTitleStyle,
): string {
  const head = marker
    ? `${marker}${style.markerSeparator}${style.brand}`
    : style.brand;
  return project ? `${head}${style.separator}${project}` : head;
}
