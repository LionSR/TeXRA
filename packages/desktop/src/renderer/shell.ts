/** What the rail shows: one record for the window, above each session's own
 *  `Surface`. */
export interface Shell {
  /** Which project the view is showing. */
  readonly active: string;
  /** Rail order, user-arranged. */
  readonly open: readonly string[];
  /** Rail rows the user collapsed. */
  readonly collapsed: readonly string[];
}
