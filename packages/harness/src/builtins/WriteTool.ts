import { Effect, FileSystem, Schema } from 'effect';
import { ToolContext } from '@tools/core/ToolTypes';

import type { ToolResult } from '@shared/schemas';
import { TRIVIAL_WRITE_OUTPUT } from '@shared/transcript/toolRowModel';
import { applyFileEdit, resolveWritableTarget } from '@builtins/fileEditFlow';
import { countLines, formatResultCount } from '@utils/text/stringUtils';
import { defineTool } from '@tools/core/definition';
import { toolPathField } from '@tools/core/inputSchema';

const WriteInputSchema = Schema.Struct({
  path: toolPathField,
  content: Schema.String.annotate({
    description: 'The full file contents to write.',
  }),
});

const write = Effect.fn('WriteFileTool.execute')(function* (
  input: typeof WriteInputSchema.Type,
): Effect.fn.Return<ToolResult, Error, ToolContext | FileSystem.FileSystem> {
  const prepared = yield* resolveWritableTarget(input.path);
  const { original } = prepared;
  const displayPath = prepared.file.display;

  return yield* applyFileEdit({
    target: prepared,
    content: input.content,
    present: (written) => {
      const originalLineCount = countLines(original ?? '');
      const newLineCount = countLines(written);
      const action = original === null ? 'Created' : 'Overwrote';
      return {
        summary: `${action} ${displayPath} (${formatResultCount(newLineCount, 'line')})`,
        output:
          originalLineCount > 0
            ? `${TRIVIAL_WRITE_OUTPUT}\n\nReplaced ${formatResultCount(originalLineCount, 'line')} with ${formatResultCount(newLineCount, 'line')}.`
            : TRIVIAL_WRITE_OUTPUT,
      };
    },
  });
});

export const WriteFileTool = defineTool({
  name: 'write_file',
  description:
    'Overwrite a file with the provided content. Creates the file if it does not exist.',
  schema: WriteInputSchema,
  execute: write,
});
