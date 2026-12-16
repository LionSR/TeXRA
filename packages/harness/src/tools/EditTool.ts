// Third-party imports
import { Effect, FileSystem, Schema } from 'effect';
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports - tools
import type { AppSignals } from '@platform/appSignals';
import { WorkspaceFs } from '@platform/rootedFs';
import { ToolError, type ToolResult } from '@shared/schemas';
import {
  applyApprovedFileEdit,
  resolveWritableTarget,
} from '@tools/fileEditFlow';
import { pluralize } from '@utils/text/stringUtils';

// Local file imports
import { defineTool } from './core/definition';
import { optionalInput } from './core/inputSchema';

const EditInputSchema = Schema.Struct({
  path: Schema.String.annotate({
    description:
      'Absolute path or path relative to the run’s working directory.',
  }),
  old_str: Schema.String.annotate({
    description:
      'Exact literal text to replace, without read_file line-number prefixes.',
  }),
  new_str: Schema.String.annotate({
    description: 'Replacement text to write in place of old_str.',
  }),
  replace_all: optionalInput(
    Schema.Boolean,
    'Replace every occurrence instead of requiring one unique match.',
  ),
});

type EditInput = typeof EditInputSchema.Type;

const edit = Effect.fn('EditFileTool.execute')(function* (
  input: EditInput,
): Effect.fn.Return<
  ToolResult,
  Error,
  ToolContext | FileSystem.FileSystem | WorkspaceFs | AppSignals
> {
  const { old_str, new_str, replace_all } = input;
  const prepared = yield* resolveWritableTarget(input.path);
  const { displayPath, original } = prepared;
  if (original === null) {
    return yield* new ToolError(
      `${displayPath} does not exist. Create it with write_file.`,
    );
  }
  if (old_str.length === 0) {
    return yield* new ToolError(
      `old_str must not be empty for ${displayPath}.`,
    );
  }

  // Keep the gaps between non-overlapping matches. A unique edit only
  // needs the first gap, even if a common word occurs on every line.
  const parts: string[] = [];
  let count = 0;
  let start = 0;
  for (
    let index = original.indexOf(old_str);
    index !== -1;
    index = original.indexOf(old_str, start)
  ) {
    if (replace_all || count === 0) parts.push(original.slice(start, index));
    start = index + old_str.length;
    count++;
  }
  if (count === 0)
    return yield* new ToolError(`old_str not found in ${displayPath}.`);
  if (!replace_all && count > 1)
    return yield* new ToolError(
      `old_str matches ${count} locations in ${displayPath}.`,
    );
  parts.push(original.slice(start));
  const occurrenceWord = pluralize(count, 'occurrence');
  return yield* applyApprovedFileEdit({
    target: prepared,
    // join inserts dollar signs in LaTeX and code verbatim.
    proposedContent: parts.join(new_str),
    sourceTool: 'edit_file',
    present: () => ({
      summary: `Edited ${displayPath}: replaced ${count} ${occurrenceWord}`,
      output: `Replaced ${count} ${occurrenceWord}.`,
    }),
  });
});

export const EditFileTool = defineTool({
  name: 'edit_file',
  requiresApproval: 'inBody',
  description:
    'Replace one unique, nonempty literal match in an existing file, or set `replace_all: true` to replace every match.',
  schema: EditInputSchema,
  execute: edit,
});
