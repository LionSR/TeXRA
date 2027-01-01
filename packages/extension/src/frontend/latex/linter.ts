// Third-party imports
import { Effect, Fiber, Option, Schema } from 'effect';
import * as vscode from 'vscode';

// Local imports - common
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { openFileInEditor } from '@frontend/vscode/vscodeEditor';
import { firstEventOrTimeout } from '@frontend/vscode/vscodeEvents';
import { isLatexFile } from '@texra/common/files/fileHandlingRules';
import {
  diagnosticReport,
  DiagnosticSeveritySchema,
} from '@texra/tools/diagnosticFormatting';
import type { DiagnosticRead } from '@texra/tools/editorHost';

const CHANNEL = 'LinterUtils';
const DIAGNOSTIC_UPDATE_TIMEOUT_MS = 7500;

/** A file's diagnostics could not be read: the LaTeX build the read triggers
 *  faulted, or VS Code's diagnostics collection threw. */
class DiagnosticsReadFailed extends Schema.TaggedError<DiagnosticsReadFailed>()(
  'DiagnosticsReadFailed',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/**
 * Prepare the requested report here so a count never sends messages or
 * source ranges to the service. For LaTeX, build first to refresh diagnostics.
 */
export const getLinterMessages = Effect.fn('linter.getLinterMessages')(
  function* ({ path: filePath, command }: DiagnosticRead) {
    const fileUri = vscode.Uri.file(filePath);

    if (isLatexFile(filePath)) {
      yield* triggerLaTeXBuild(fileUri);
    }

    const diagnostics = yield* Effect.try({
      try: () => vscode.languages.getDiagnostics(fileUri),
      catch: (cause) =>
        new DiagnosticsReadFailed({
          message: 'Could not read diagnostics for this file.',
          cause,
        }),
    });
    // Another extension wrote these, and nothing checks the number it gave:
    // the formatter indexes its labels by the four severities VS Code defines.
    for (const diagnostic of diagnostics) {
      if (!DiagnosticSeveritySchema.literals.includes(diagnostic.severity))
        return yield* new DiagnosticsReadFailed({
          message: `A diagnostic for this file has severity ${String(diagnostic.severity)}, which VS Code does not define.`,
        });
      if (
        command === 'list' &&
        (typeof diagnostic.message !== 'string' ||
          !Number.isInteger(diagnostic.range?.start?.line))
      )
        return yield* new DiagnosticsReadFailed({
          message:
            'A diagnostic for this file has an invalid message or line number.',
        });
    }
    const { summary, details } = diagnosticReport(command, diagnostics);
    return summary + details;
  },
);

/** Wait for a file's diagnostics to change, or for the timeout. */
function waitForDiagnosticsChange(uri: vscode.Uri): Effect.Effect<void> {
  const targetKey = uri.toString().toLowerCase();

  return firstEventOrTimeout<void>(
    (report) =>
      vscode.languages.onDidChangeDiagnostics((event) => {
        const hasMatch = event.uris.some(
          (eventUri) => eventUri.toString().toLowerCase() === targetKey,
        );
        if (hasMatch) report();
      }),
    DIAGNOSTIC_UPDATE_TIMEOUT_MS,
  ).pipe(
    Effect.tap((observed) =>
      Option.isNone(observed)
        ? Effect.logDebug(`Timed out waiting for diagnostics: ${uri.fsPath}`)
        : Effect.void,
    ),
    Effect.asVoid,
  );
}

/** Trigger a LaTeX build and wait for diagnostics to update. */
const triggerLaTeXBuild = (fileUri: vscode.Uri) => {
  const buildFailed = (cause: unknown) =>
    new DiagnosticsReadFailed({
      message: 'The LaTeX build that refreshes diagnostics failed.',
      cause,
    });

  return Effect.gen(function* () {
    // The build reads the file from disk, so a dirty buffer is saved first.
    const editor = yield* openFileInEditor(fileUri.fsPath, {
      preserveFocus: true,
    }).pipe(Effect.mapError(buildFailed));
    if (editor.document.isDirty) {
      yield* Effect.tryPromise({
        try: () => editor.document.save(),
        catch: buildFailed,
      });
    }

    // Subscribed before the build is triggered, so an update the build
    // produces is not missed.
    const diagnosticsWait = yield* Effect.forkChild(
      waitForDiagnosticsChange(fileUri),
      { startImmediately: true },
    );

    yield* executeVscodeCommand('latex-workshop.build', fileUri).pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          `Failed to trigger LaTeX build: ${toErrorMessage(error)}`,
        ),
      ),
    );
    yield* Fiber.join(diagnosticsWait);
  }).pipe(withLogChannel(CHANNEL));
};
