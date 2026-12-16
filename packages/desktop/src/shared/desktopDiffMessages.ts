import { Schema } from 'effect';
import { NonNegativeIntSchema } from '@texra-ai/worldline/schemas';

// A project sends the Review pane both texts and the edit's line counts.
// The renderer can open a read-only diff with no access to the filesystem.
export const DESKTOP_DIFF_COMMANDS = Object.freeze({
  SHOW_DIFF: 'desktop:showDiff',
  CLOSE_DIFF: 'desktop:closeDiff',
} as const);

export const DesktopShowDiffMessageSchema = Schema.Struct({
  session: Schema.NonEmptyString,
  command: Schema.Literal(DESKTOP_DIFF_COMMANDS.SHOW_DIFF),
  /**
   * Names the diff this message opens, so the `desktop:closeDiff` below can
   * close that diff and no other. A tool-edit preview uses its request id.
   */
  previewId: Schema.NonEmptyString,
  title: Schema.String,
  // The one path the Review workbench displays. Always supplied by the
  // producer; no fallback reconstruction in the renderer.
  displayPath: Schema.String,
  originalText: Schema.String,
  proposedText: Schema.String,
  additions: NonNegativeIntSchema,
  deletions: NonNegativeIntSchema,
  // Monaco language id (e.g. 'plaintext', 'typescript', 'latex'). The
  // renderer falls back to 'plaintext' on unknown values.
  language: Schema.String,
});

export type DesktopShowDiffMessage =
  (typeof DesktopShowDiffMessageSchema)['Type'];

export const DesktopCloseDiffMessageSchema = Schema.Struct({
  session: Schema.NonEmptyString,
  command: Schema.Literal(DESKTOP_DIFF_COMMANDS.CLOSE_DIFF),
  /**
   * The `previewId` of the diff the sender opened. The Review pane keys its
   * reviews by this id, so the renderer drops this review and no other (a
   * second pending edit of the same file stays), and the Review tab goes
   * only once that empties the pane.
   */
  previewId: Schema.NonEmptyString,
});
