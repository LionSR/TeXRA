// Third-party imports
import { Effect, Result, Schema } from 'effect';
import * as Base64 from 'effect/encoding/Base64';
import { workspaceRelativePath } from '@texra-ai/worldline/node';
import { PositiveIntSchema } from '@texra-ai/worldline/schemas';
import {
  ToolContext,
  resolveToolPath,
  describedString,
  executed,
  nullishWithDefault,
  optionalInput,
  ToolError,
  defineTool,
} from '@texra-ai/worldline/plugins';

// Local imports
import type { PageReport } from '@texra/shared/session/livePage';

// Local file imports
import { EditorHost, type EditorCapability } from './editorHost';

const LookAtPageInputSchema = Schema.Struct({
  path: describedString('Path to the HTML file, inside the project.'),
  open: nullishWithDefault(
    Schema.Boolean,
    false,
    'Look at the user’s own copy, as they left it in the conversation on their screen, not at a fresh one. `path` can then also be the <title> of a page written in a reply. The script runs in that copy, so it can also change what they see.',
  ),
  script: nullishWithDefault(
    Schema.String,
    '',
    'JavaScript to run in the page before the picture, as the body of an async function: move a slider, click, wait for an animation, read a value. What it returns comes back.',
  ),
  width: optionalInput(
    PositiveIntSchema,
    'Width of a fresh copy in CSS pixels. Defaults to the width a reply has in the user’s window now.',
  ),
});

const section = (title: string, lines: readonly string[]): string =>
  lines.length === 0 ? '' : `\n${title}:\n${lines.join('\n')}`;

const reportText = (page: string, report: PageReport): string =>
  [
    report.picture === undefined
      ? `No picture of ${page}.`
      : `Drew ${page} at ${Math.round(report.picture.width)} × ${Math.ceil(report.picture.height)} CSS pixels.`,
    report.value === undefined ? '' : `\nReturned: ${report.value}`,
    section('Errors', report.errors),
    section('Console', report.said),
  ].join('');

export const LookAtPageTool = defineTool({
  name: 'look_at_page',
  // Offered while a window attached for the session draws pages; the check
  // below covers a window that detaches mid-step.
  hostCapability: 'drawPage' satisfies EditorCapability,
  // The page's code runs here and may read the project's files.
  requiresApproval: true,
  description:
    'Look at an HTML page of the project as the user’s window draws it in a reply. Returns its picture, its errors and its console. It draws a fresh copy the user does not see, or looks at theirs with `open`. The picture shows a scrolled <textarea> from its top.',
  schema: LookAtPageInputSchema,
  execute: Effect.fn('LookAtPageTool.call')(function* (input) {
    const { env } = yield* ToolContext;
    const { drawPage } = (yield* EditorHost).at(env.roots.storage);
    if (!drawPage)
      return yield* new ToolError('No TeXRA window is open to draw the page.');
    const { absolute, display } = yield* resolveToolPath(env, input.path);
    const report = yield* drawPage({
      path: workspaceRelativePath(env.roots.workspace, absolute),
      open: input.open ? input.path.trim() : undefined,
      width: input.width ?? undefined,
      script: input.script,
    }).pipe(Effect.mapError(({ message }) => new ToolError(message)));
    const text = reportText(
      input.open ? `the user’s copy of ${display}` : display,
      report,
    );
    const picture = Base64.decode(report.picture?.url.split(',')[1] ?? '');
    if (Result.isFailure(picture) || picture.success.length === 0)
      return yield* new ToolError(text);
    return {
      ...executed(
        text,
        input.open
          ? `Looked at ${display} on your screen`
          : `Looked at ${display}`,
      ),
      files: [
        {
          path: `${display}.png`,
          mimeType: 'image/png',
          bytes: Uint8Array.from(picture.success),
          description: `${display} as drawn`,
        },
      ],
    };
  }),
});
