import { Schema } from 'effect';
import { NonNegativeIntSchema } from '@texra-ai/worldline/schemas';

// A project sends the Review pane both texts and the edit's line counts.
// The renderer can open a read-only diff with no access to the filesystem.
export const DESKTOP_DIFF_COMMANDS = Object.freeze({
  SHOW_DIFF: 'desktop:showDiff',
} as const);

export const DesktopShowDiffMessageSchema = Schema.Struct({
  session: Schema.NonEmptyString,
  command: Schema.Literal(DESKTOP_DIFF_COMMANDS.SHOW_DIFF),
  /** Names the diff: one opened again under its name replaces it. */
  previewId: Schema.NonEmptyString,
  title: Schema.String,
  // The one path the Review workbench displays. Always supplied by the
  // producer; no fallback reconstruction in the renderer.
  displayPath: Schema.String,
  originalText: Schema.String,
  proposedText: Schema.String,
  additions: NonNegativeIntSchema,
  deletions: NonNegativeIntSchema,
});

export type DesktopShowDiffMessage =
  (typeof DesktopShowDiffMessageSchema)['Type'];
