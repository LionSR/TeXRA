/**
 * A finished edit's diff tab: the file as it stands, beside the same file
 * with the edit taken back out. That second text exists only in memory, so
 * the editor reads it through a document provider that lives as long as the
 * window's view.
 */

import { Effect, type Scope } from 'effect';
import * as vscode from 'vscode';

import { fromHost } from '@texra/controllers/session/hostCallFailure';
import type { GuiWindowHost } from '@texra/controllers/session/openGuiWindow';
import { finishedEditTitle } from '@ui/copy/toolEditPreview';

const SCHEME = 'texra-before-edit';

/** Register the provider for the caller's scope; answers the verb that
 *  opens an edit's diff tab. One tab per file: its next edit replaces it. */
export const finishedEditDiff: Effect.Effect<
  GuiWindowHost['showEdit'],
  never,
  Scope.Scope
> = Effect.gen(function* () {
  const before = new Map<string, string>();
  const changed = new vscode.EventEmitter<vscode.Uri>();
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vscode.Disposable.from(
        changed,
        vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
          onDidChange: changed.event,
          provideTextDocumentContent(uri) {
            const text = before.get(uri.path);
            // A tab the editor restored from an earlier window has no text
            // here; an empty side would read as a file written from nothing.
            if (text === undefined)
              throw new Error(
                'This diff is no longer held. Open it again from the task.',
              );
            return text;
          },
        }),
      ),
    ),
    (registration) => Effect.sync(() => registration.dispose()),
  );
  return (edit) =>
    Effect.suspend(() => {
      const file = vscode.Uri.file(edit.absolutePath);
      const earlier = file.with({ scheme: SCHEME });
      before.set(earlier.path, edit.before);
      changed.fire(earlier);
      return fromHost('vscode.diff', () =>
        vscode.commands.executeCommand(
          'vscode.diff',
          earlier,
          file,
          finishedEditTitle(edit.path),
        ),
      ).pipe(Effect.asVoid);
    });
});
