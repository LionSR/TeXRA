// Third-party imports
import { Effect } from 'effect';

// Local imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { runGuardedLatexCommand } from '@frontend/editor/activeFileGuards';
import { showLoggedInfoMessage } from '@frontend/ui/errorHandlingUtils';
import { LATEX_COMMANDS_CHANNEL as CHANNEL } from '@texra/latex/latexLogging';
import { resolveLatexFormatter } from '@texra/latex/formatter/texFormatter';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ProcessServices } from '@texra-ai/worldline/host';

export function handleIndentCurrentTeX(
  roots: WorkspaceRoots,
): Effect.Effect<void, Error, ProcessServices> {
  return runGuardedLatexCommand(
    roots,
    {
      action: 'indent LaTeX document',
      saveDocument: true,
      errorMessage: 'Error formatting the LaTeX file',
    },
    Effect.fnUntraced(function* (relativePath) {
      yield* Effect.logDebug(`Indenting LaTeX file: ${relativePath}`);

      // An explicit user action: a disabled formatter notifies instead of
      // succeeding quietly.
      const formatter = yield* resolveLatexFormatter(roots);
      if (!formatter) {
        yield* showLoggedInfoMessage(
          'LaTeX formatter is disabled; no changes were made.',
        );
        return;
      }

      // A run that fails is reported by the guard, with the tool's reason.
      yield* formatter.run(relativePath, roots.workspace);
      yield* showLoggedInfoMessage('Formatted LaTeX file.');
    }),
  ).pipe(withLogChannel(CHANNEL));
}
