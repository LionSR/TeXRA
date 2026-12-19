import { joinFacts, type ToolEditRequest } from '@texra-ai/worldline/schemas';
import { formatLineChanges } from '@ui/copy/format';

/** A tool edit's diff, as every host names it: the tool, the file, and how
 *  many lines it changes. */
export function toolEditDiffLabel(
  request: Pick<ToolEditRequest, 'sourceTool' | 'relativePath' | 'lineChanges'>,
) {
  const { lineChanges } = request;
  return {
    title: joinFacts([
      `Tool edit (${request.sourceTool}): ${request.relativePath}`,
      lineChanges.added + lineChanges.removed > 0 &&
        formatLineChanges(lineChanges),
    ]),
    displayPath: request.relativePath,
  };
}

/** The control that opens an edit's diff, pending or finished. */
export const OPEN_DIFF = 'Open diff';

/** A finished edit's diff, as every host titles it. */
export const finishedEditTitle = (relativePath: string): string =>
  `Edit of ${relativePath}`;

/** Where a tool edit's diff cannot be shown: why, in the host's words. */
export const previewUnavailable = (reason: string): string =>
  `Preview unavailable: ${reason}`;

const notApplied = (relativePath: string) =>
  `Your changes to ${relativePath} were not applied because the approval request closed.`;

/**
 * What a window says when a tool edit's request closes without the changes
 * the user made to its proposed copy there: another window or the terminal
 * answered it, or a session approval or a stop decided it. The host keeps
 * the changes where the user can still reach them and names the place.
 */
export const UNAPPLIED_TOOL_EDIT = Object.freeze({
  /** Kept in an editor of their own. */
  inEditor: (relativePath: string): string =>
    `${notApplied(relativePath)} They are open in a new editor.`,
  /** Kept in the file the user's editor saved them to. */
  inFile: (relativePath: string, file: string): string =>
    `${notApplied(relativePath)} They are kept in ${file}.`,
});
