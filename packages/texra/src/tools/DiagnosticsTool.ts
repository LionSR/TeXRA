// Node imports

// Third-party imports
import { Effect, Schema } from 'effect';
import { ToolContext } from '@texra-ai/worldline/plugins';
import {
  CriticismConfidenceSchema,
  CriticismSeveritySchema,
} from '@texra/latex/criticismParser';

// Local imports
import {
  OneBasedLineSchema,
  settingName,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { INLINE_CRITICISM_SETTING } from '@texra/shared/settings/texraSettings';
import {
  resolveToolPath,
  type ToolPathCall,
  describedString,
  executed,
  ToolError,
  defineTool,
  type ToolResult,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import {
  countBySeverity,
  formatCounts,
  withMessageList,
} from '@texra/tools/diagnosticFormatting';

// Local file imports
import {
  EditorHost,
  type EditorCapabilities,
  type EditorCapability,
} from './editorHost';

const CHANNEL = 'DiagnosticsTool';

const DiagnosticsPathSchema = describedString(
  'Absolute path or path relative to the run’s working directory.',
);

const DiagnosticsInputSchema = Schema.Union([
  Schema.Struct({
    command: Schema.Literal('list').annotate({
      description: 'Retrieve full linter diagnostics for a file.',
    }),
    path: DiagnosticsPathSchema,
  }),
  Schema.Struct({
    command: Schema.Literal('count').annotate({
      description:
        'Retrieve a severity-count summary of linter diagnostics for a file.',
    }),
    path: DiagnosticsPathSchema,
  }),
  Schema.Struct({
    command: Schema.Literal('add').annotate({
      description:
        'Push a critique annotation as a diagnostic (squiggle + Problems panel entry) without inserting a literal \\criticize{...}{...}{...} macro into the document.',
    }),
    path: DiagnosticsPathSchema,
    line: OneBasedLineSchema.annotate({
      description: '1-based line number where the issue occurs.',
    }),
    message: Schema.NonEmptyString.annotate({
      description: 'Description of the issue.',
    }),
    severity: CriticismSeveritySchema.annotate({
      description:
        'Severity 0–5, the \\criticize scale: 5 fatal (invalidates a main claim or result), 4 critical (seriously weakens the paper), 3 major, 2 minor, 1 cosmetic, 0 verified correct.',
    }),
    confidence: CriticismConfidenceSchema.annotate({
      description:
        'Confidence 1–5: 5=certain, 4=high certainty with minor subjectivity, 3=reasonable but field-dependent, 2=subjective, 1=speculative.',
    }),
  }),
]);

type DiagnosticsInput = typeof DiagnosticsInputSchema.Type;

const readDiagnostics = Effect.fn('DiagnosticsTool.readDiagnostics')(function* (
  call: ToolPathCall,
  linter: EditorCapabilities['readDiagnostics'],
  input: Extract<DiagnosticsInput, { command: 'list' | 'count' }>,
): Effect.fn.Return<ToolResult, ToolError> {
  const { command, path } = input;
  const { absolute: diagnosticsPath, display } = yield* resolveToolPath(
    call,
    path,
  );
  if (!linter) {
    return yield* new ToolError(
      'Diagnostics capability unavailable: this session has no diagnostics provider.',
    );
  }

  // The host's own failure, matched by tag: its message says whether the
  // refresh build faulted or the collection itself threw, and the agent is
  // told which.
  const messages = yield* linter(diagnosticsPath).pipe(
    Effect.catchTag('DiagnosticsReadFailed', (error) =>
      Effect.logError(
        `Failed to collect diagnostics for ${diagnosticsPath}: ${error.message}`,
      ).pipe(
        withLogChannel(CHANNEL),
        Effect.flatMap(() =>
          Effect.fail(
            new ToolError(`Failed to collect diagnostics: ${error.message}`),
          ),
        ),
      ),
    ),
  );
  const counts = countBySeverity(messages);
  // Use the same display path as the file tools.
  const header = `${display}: ${formatCounts(counts)}`;
  const summary = `Diagnostics ${command} for ${display}`;

  return executed(
    command === 'count' ? header : withMessageList(header, messages),
    summary,
  );
});

const addCriticism = Effect.fn('DiagnosticsTool.addCriticism')(function* (
  call: ToolPathCall,
  addCriticismSink: EditorCapabilities['addCriticism'],
  input: Extract<DiagnosticsInput, { command: 'add' }>,
): Effect.fn.Return<ToolResult, ToolError> {
  const { path, line, message, severity, confidence } = input;
  if (!addCriticismSink) {
    return yield* new ToolError(
      'Diagnostics add capability unavailable: this session has no criticism sink.',
    );
  }

  const { absolute: absolutePath, display } = yield* resolveToolPath(
    call,
    path,
  );
  const accepted = yield* addCriticismSink({
    absolutePath,
    line,
    message,
    severity,
    confidence,
  }).pipe(
    Effect.mapError(
      (error) =>
        new ToolError(`Failed to add criticism: ${toErrorMessage(error)}`),
    ),
    Effect.tapError((error) =>
      Effect.logError(error.message).pipe(withLogChannel(CHANNEL)),
    ),
  );
  if (!accepted) {
    return executed(
      `Inline criticism diagnostics are disabled. Ask the user to turn on the ${settingName(INLINE_CRITICISM_SETTING)} setting to surface critiques as diagnostics.`,
      'Criticism not accepted',
    );
  }
  const summary = `Added criticism for ${display}:${line} (S${severity}/C${confidence})`;
  return executed(summary, summary);
});

const diagnose = Effect.fn('DiagnosticsTool.call')(function* (
  input: DiagnosticsInput,
) {
  const { env } = yield* ToolContext;
  const editor = (yield* EditorHost).at(env.roots.storage);
  return yield* input.command === 'add'
    ? addCriticism(env, editor.addCriticism, input)
    : readDiagnostics(env, editor.readDiagnostics, input);
});

export const DiagnosticsTool = defineTool({
  name: 'diagnostics',
  // Offered while an editor attached for the session reads diagnostics
  // (`EditorHost`): the extension's own session, or a service task with
  // one of its windows.
  hostCapability: 'readDiagnostics' satisfies EditorCapability,
  description: `Inspect or annotate diagnostics for a file. Use "list" for full linter diagnostics or "count" for a severity summary. Use "add" to push a critique annotation as an editor diagnostic (squiggle and Problems panel entry) without modifying the file. The "add" command requires the ${settingName(INLINE_CRITICISM_SETTING)} setting and reports "not accepted" when disabled. Criticisms added this way are returned by "list".`,
  schema: DiagnosticsInputSchema,
  execute: diagnose,
});
