/**
 * The Shell: one record per view
 * instance, above the per-session `Surface`. It is what lets a rail row
 * choose a project: a `Surface` is per session and cannot say which session,
 * a `SessionListing` is a fact about one session, and the layer map is a
 * cache, not a selection. Search has one home, the command
 * palette, so the record carries no needle of its own.
 */

export interface Shell {
  /** Which project the view is showing. */
  readonly active: string;
  /** Rail order, user-arranged. */
  readonly open: readonly string[];
  /** Rail rows the user collapsed. */
  readonly collapsed: readonly string[];
}
