// Third-party imports
import { Effect, FileSystem, Schema } from 'effect';
import { statIfPresent } from '@texra-ai/worldline/node';
import { hasExtension } from '@texra-ai/worldline/schemas';
import {
  ToolContext,
  resolveToolPath,
  describedString,
  nullishWithDefault,
  executed,
  ToolError,
  defineTool,
} from '@texra-ai/worldline/plugins';

// Local imports

// Local file imports
import { EditorHost, type EditorCapability } from './editorHost';

const OpenPdfInputSchema = Schema.Struct({
  path: describedString('Path to the PDF file to open.'),
  preserve_focus: nullishWithDefault(
    Schema.Boolean,
    false,
    'Whether the editor should preserve focus after opening.',
  ),
});

type OpenPdfInput = typeof OpenPdfInputSchema.Type;

export const OpenPdfTool = defineTool({
  name: 'open_pdf',
  // Offered while an editor attached for the session opens PDFs; the
  // check below covers a window that detaches mid-step.
  hostCapability: 'openPdf' satisfies EditorCapability,
  description:
    'Show a PDF to the user in the host viewer. Use an absolute path or a path relative to the run’s working directory.',
  schema: OpenPdfInputSchema,
  execute: Effect.fn('OpenPdfTool.call')(function* (input: OpenPdfInput) {
    const { env } = yield* ToolContext;
    const openPdf = (yield* EditorHost).at(env.roots.storage).openPdf;
    if (!openPdf) {
      return yield* new ToolError(
        'open_pdf is not available in this host. Open the PDF manually, or use a host that registers a PDF opener.',
      );
    }

    // Resolved and named as the file tools do: a file in run storage is an
    // absolute path like any other outside the working directory.
    const { absolute, display: displayPath } = yield* resolveToolPath(
      env,
      input.path,
    );

    if (!hasExtension(absolute, '.pdf')) {
      return yield* new ToolError(
        `open_pdf only opens PDF files: ${displayPath}`,
      );
    }
    // The path is already absolute (the resolution above produced it), so
    // the read goes through the process filesystem. A missing path, or a path
    // whose parent is not a directory, is "not found"; anything else (a
    // permission denial) is the caller's to see, as the facade's own stat was.
    const fs = yield* FileSystem.FileSystem;
    const info = yield* statIfPresent(fs, absolute);
    if (info?.type !== 'File') {
      return yield* new ToolError(`PDF file not found: ${displayPath}`);
    }

    // The host viewer's own failure, matched by tag: the agent is told the
    // viewer refused rather than seeing an unknown rejection escape the tool.
    yield* openPdf({
      path: absolute,
      preserveFocus: input.preserve_focus,
    }).pipe(
      Effect.catchTag('PdfOpenFailed', (error) =>
        Effect.fail(
          new ToolError(`Failed to open PDF ${displayPath}: ${error.message}`),
        ),
      ),
    );

    const message = `Opened PDF: ${displayPath}`;
    return executed(message, message);
  }),
});
