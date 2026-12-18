// Third-party imports
import { Effect, FileSystem, Schema } from 'effect';
import { ToolContext } from '@tools/core/ToolTypes';

// Local imports - tools
import type { AppSignals } from '@platform/appSignals';
import { WorkspaceFs } from '@platform/rootedFs';
import type { ToolResult } from '@shared/schemas';
import { TRIVIAL_WRITE_OUTPUT } from '@shared/transcript/toolRowModel';
import {
  applyApprovedFileEdit,
  resolveWritableTarget,
} from '@tools/fileEditFlow';
import { countLines, formatResultCount } from '@utils/text/stringUtils';

// Local file imports
import { defineTool } from './core/definition';

const WriteInputSchema = Schema.Struct({
  path: Schema.String.annotate({
    description:
      'Absolute path or path relative to the run’s working directory.',
  }),
  content: Schema.String.annotate({
    description: 'The full file contents to write.',
  }),
});

type WriteInput = typeof WriteInputSchema.Type;

const write = Effect.fn('WriteFileTool.execute')(function* (
  input: WriteInput,
): Effect.fn.Return<
  ToolResult,
  Error,
  ToolContext | FileSystem.FileSystem | WorkspaceFs | AppSignals
> {
  const prepared = yield* resolveWritableTarget(input.path);
  const { displayPath, original } = prepared;

  return yield* applyApprovedFileEdit({
    target: prepared,
    proposedContent: input.content,
    sourceTool: 'write_file',
    present: (appliedContent) => {
      const originalLineCount = countLines(original ?? '');
      const newLineCount = countLines(appliedContent);
      const action = original === null ? 'Created' : 'Overwrote';
      const replacementNote =
        originalLineCount > 0
          ? `Replaced ${formatResultCount(originalLineCount, 'line')} with ${formatResultCount(newLineCount, 'line')}.`
          : undefined;
      return {
        summary: `${action} ${displayPath} (${formatResultCount(newLineCount, 'line')})`,
        output: replacementNote
          ? `${TRIVIAL_WRITE_OUTPUT}\n\n${replacementNote}`
          : TRIVIAL_WRITE_OUTPUT,
      };
    },
  });
});

export const WriteFileTool = defineTool({
  name: 'write_file',
  requiresApproval: 'inBody',
  description:
    'Overwrite a file with the provided content. Creates the file if it does not exist.',
  schema: WriteInputSchema,
  execute: write,
});
