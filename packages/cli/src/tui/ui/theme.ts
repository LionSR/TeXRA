// Centralized layout dimensions for the TUI. Import from here instead of
// re-declaring per-file so spacing stays consistent across forms and modals.

/** Floor for modal/transcript content widths so wrapping never collapses to 0. */
const MIN_MODAL_CONTENT_WIDTH = 20;

export function clampModalWidth(
  width: number,
  min: number = MIN_MODAL_CONTENT_WIDTH,
): number {
  return Math.max(min, width);
}
