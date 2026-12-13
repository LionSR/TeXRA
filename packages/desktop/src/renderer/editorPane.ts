// One file in a Monaco editor: open, read, edit, save.
//
// The desktop app is not VS Code, so users have no other way to read a file
// an agent just rewrote. This is deliberately minimal: no debugger, no
// extensions.
//
// Monaco arrives through the shared @ui/monaco/monacoLoader so the worker
// setup is identical to the diff viewer's (that config is a module global; two
// copies would race).
//
// File I/O goes over IPC to the main process, which owns the only trustworthy
// view of the filesystem: the renderer is sandboxed with no node integration.
// The file's reads and writes take its lane in turn, and a newer open
// supersedes an older one by interrupting it, so no result needs checking
// for staleness after it arrives.

import {
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  FiberSet,
  type ManagedRuntime,
  Schema,
  Scope,
  Semaphore,
} from 'effect';

import { ensureError } from '@texra-ai/worldline/schemas';
import type { Theme } from '@texra/shared/ipc';
import { loadMonaco, type MonacoModule } from '@ui/monaco/monacoLoader';
import { applyMonacoTheme } from './monacoTheme';
import { monacoPresentationOptions } from './monacoOptions';
import { installMonacoCommandDescriptions } from './monacoCommandDescriptions';
import { monacoLanguageForPath } from '@ui/highlighting/languageForPath';

import { createEditorFileNotice } from './editorFileNotice';

type CodeEditor = ReturnType<MonacoModule['editor']['create']>;
type TextModel = ReturnType<MonacoModule['editor']['createModel']>;

/** Why the editor could not load, or a file request was not carried out. */
export class EditorPaneError extends Schema.TaggedError<EditorPaneError>()(
  'EditorPaneError',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** The opened file: its model and what this pane last read from or wrote
 *  to the file, which a save sends as its base, so it lands only while the
 *  file still holds it. */
interface LoadedFile {
  readonly model: TextModel;
  disk: string;
}

interface EditorPaneCallbacks {
  readFile(path: string): Effect.Effect<string, EditorPaneError>;
  /** Writes `contents` while the file still holds `base` (null: whatever
   *  it holds); `changedOnDisk` when something else rewrote it. */
  writeFile(
    path: string,
    contents: string,
    base: string | null,
  ): Effect.Effect<'saved' | 'changedOnDisk', EditorPaneError>;
  /** The file's unsaved state changed; the tab strip redraws its mark, which
   *  it reads back through `hasUnsavedChanges`. */
  onDirtyChange(path: string): void;
  onError(error: unknown): void;
}

interface EditorPane {
  readonly element: HTMLElement;
  /** Shows the file: read from disk the first time, and brought up to date
   *  with disk afterwards while it has no edits. */
  open(): Promise<void>;
  /** Re-reads the file from disk while it has no edits. */
  refresh(): Promise<void>;
  setTheme(theme: Theme): void;
  /** Re-lays-out Monaco after its container resizes or becomes visible. */
  layout(): void;
  hasUnsavedChanges(): boolean;
  save(): Promise<void>;
  dispose(): void;
}

/** The editor of the workspace file at `path`. `runtime` is the renderer's
 *  one runtime: the pane enters Effect through it, and runs everything it
 *  starts in a scope of its own. */
export function createEditorPane(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  path: string,
  callbacks: EditorPaneCallbacks,
): EditorPane {
  const element = document.createElement('div');
  element.className = 'desktop-editor-pane';

  const editorHost = document.createElement('div');
  editorHost.className = 'desktop-editor-surface';
  const disposeCommandTooltips = installMonacoCommandDescriptions(editorHost);
  const notice = createEditorFileNotice(path, {
    onError: callbacks.onError,
    retrySave: () => void save(),
  });
  element.append(notice.element, editorHost);

  let disposed = false;
  let monaco: MonacoModule | undefined;
  let editor: CodeEditor | undefined;
  let theme: Theme = 'dark';
  let loaded: LoadedFile | undefined;
  let dirty = false;
  /** A read or a save is writing the model: its change is not an edit. */
  let syncing = false;
  /** The file's reads and writes, one at a time in the order asked: a read
   *  never lands between a save's write and its bookkeeping, and each save
   *  sends the base the one before it wrote. */
  const lane = Semaphore.makeUnsafe(1);
  /** `program`, with a defect sent to the log instead of ending its fiber
   *  unseen: nothing joins the pane's fibers. */
  const logDefect = (program: Effect.Effect<void>): Effect.Effect<void> =>
    Effect.catchDefect(program, (defect) =>
      Effect.sync(() => callbacks.onError(defect)),
    );
  // Everything the pane runs lives in its scope: disposing the pane
  // interrupts whatever is still in flight.
  const scope = Scope.makeUnsafe();
  const { opening, runInPane, ensureEditor } = runtime.runSync(
    Effect.gen(function* () {
      // Monaco and the pane's editor, made once; a load that failed is
      // tried again by the next open.
      const ensureEditor = yield* Effect.cachedWithTTL(
        Effect.tryPromise({
          try: () => loadMonaco(),
          catch: (cause) =>
            new EditorPaneError({
              message: ensureError(cause).message,
              cause,
            }),
        }).pipe(
          Effect.map((loadedMonaco) => {
            monaco = loadedMonaco;
            editor = loadedMonaco.editor.create(editorHost, {
              ...monacoPresentationOptions(document.body),
              theme: applyMonacoTheme(loadedMonaco, theme, document.body),
              // Monaco measures its own container, and the pane is resized by
              // splits and divider drags, not only by the window.
              automaticLayout: true,
              // Papers and proofs have paragraph-length lines, so wrapping
              // beats a horizontal scrollbar — but wrap on word boundaries,
              // not anywhere.
              wordWrap: 'bounded',
              wordWrapColumn: 120,
              wrappingStrategy: 'simple',
              folding: true,
            });
            return { monaco: loadedMonaco, editor };
          }),
        ),
        (exit) =>
          Exit.isFailure(exit) && Cause.hasFails(exit.cause)
            ? Duration.zero
            : Duration.infinity,
      );
      return {
        /** The open in flight: a newer open interrupts it. */
        opening: yield* FiberHandle.make<void>(),
        /** Starts a fiber of the pane's scope. */
        runInPane: yield* FiberSet.makeRuntimePromise<never, void, never>(),
        ensureEditor,
      };
    }).pipe(Scope.provide(scope)),
  );
  /** Run `program` in the pane's scope; the promise resolves when it ends,
   *  however it ends (each program reports its own failures). */
  const run = (program: Effect.Effect<void>): Promise<void> =>
    disposed
      ? Promise.resolve()
      : runInPane(logDefect(program)).catch(() => undefined);
  /** Record whether the file has unsaved edits, and tell the tab strip. */
  function setDirty(next: boolean): void {
    dirty = next;
    callbacks.onDirtyChange(path);
  }

  /** Put `contents` in the model without marking the file dirty. */
  function setClean(file: LoadedFile, contents: string): void {
    file.disk = contents;
    if (file.model.getValue() === contents) return;
    syncing = true;
    try {
      file.model.setValue(contents);
    } finally {
      syncing = false;
    }
  }

  /** The file's model, read from disk on its lane the first time, or
   *  brought up to date with disk while it has no edits. */
  function currentModel(
    loadedMonaco: MonacoModule,
  ): Effect.Effect<TextModel, EditorPaneError> {
    return lane.withPermit(
      Effect.suspend(() => {
        if (loaded) return Effect.as(syncClean(loaded), loaded.model);
        return Effect.map(callbacks.readFile(path), (contents) => {
          const created = loadedMonaco.editor.createModel(
            contents,
            monacoLanguageForPath(path),
          );
          // `onDidChangeContent` fires for programmatic edits too, which is
          // correct here: only reads and saves are programmatic, and both
          // reset the flag explicitly.
          created.onDidChangeContent(() => {
            if (syncing || dirty) return;
            setDirty(true);
          });
          loaded = { model: created, disk: contents };
          return created;
        });
      }),
    );
  }

  /** Re-read a model that has no edits. Run on the file's lane. */
  function syncClean(file: LoadedFile): Effect.Effect<void, EditorPaneError> {
    return Effect.suspend(() => {
      if (dirty) return Effect.void;
      const version = file.model.getVersionId();
      return Effect.map(callbacks.readFile(path), (contents) => {
        // Typing while the read was in flight is newer than it.
        if (dirty || file.model.getVersionId() !== version) return;
        // Only a read that is accepted retires an earlier notice, so a save
        // that failed before it keeps its warning.
        notice.clear();
        setClean(file, contents);
      });
    });
  }

  /** Discard the file's edits for what is on disk now (a save found it
   *  rewritten and the user chose the disk's version). */
  function reload(): Promise<void> {
    const file = loaded;
    if (!file) return Promise.resolve();
    const version = file.model.getVersionId();
    return run(
      lane
        .withPermit(
          Effect.map(callbacks.readFile(path), (contents) => {
            // Typing since the choice is newer than it: keep it, and the
            // file's base, so its save asks again.
            if (loaded !== file || file.model.getVersionId() !== version)
              return;
            setClean(file, contents);
            setDirty(false);
            notice.clear();
          }),
        )
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() => notice.report('reload', error)),
          ),
        ),
    );
  }

  function open(): Promise<void> {
    // An open can race the first Monaco load and the read: the newest
    // interrupts the one before.
    return run(
      FiberHandle.run(
        opening,
        logDefect(
          Effect.gen(function* () {
            const made = yield* ensureEditor.pipe(
              Effect.catch((error) =>
                Effect.as(
                  Effect.sync(() => notice.report('load', error)),
                  undefined,
                ),
              ),
            );
            if (!made) return;
            const model = yield* currentModel(made.monaco);
            if (made.editor.getModel() !== model) made.editor.setModel(model);
            notice.clear();
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => notice.report('open', error)),
            ),
          ),
        ),
      ).pipe(Effect.flatMap(Fiber.await), Effect.asVoid),
    );
  }

  /** The re-read queues on the file's lane, behind a first read still in
   *  flight. */
  function refresh(): Promise<void> {
    return run(
      lane
        .withPermit(
          Effect.suspend(() => (loaded ? syncClean(loaded) : Effect.void)),
        )
        .pipe(
          // A failed re-read leaves the editor on the last version read, still
          // clean, so a later save would overwrite whatever the agent wrote
          // (or recreate a file it removed): say so.
          Effect.catch((error) =>
            Effect.sync(() => notice.report('reload', error)),
          ),
        ),
    );
  }

  /** Save the buffer. `overwrite`: replace whatever the file holds now, the
   *  user's answer to a save that found it rewritten. */
  function save(overwrite = false): Promise<void> {
    const file = loaded;
    if (!file) return Promise.resolve();
    const { model } = file;
    return run(
      lane
        .withPermit(
          Effect.suspend(() => {
            const savedVersion = model.getVersionId();
            const contents = model.getValue();
            return Effect.map(
              callbacks.writeFile(path, contents, overwrite ? null : file.disk),
              (outcome) => {
                if (outcome === 'changedOnDisk') {
                  notice.changedOnDisk({
                    overwrite: () => void save(true),
                    reload: () => void reload(),
                  });
                  return;
                }
                file.disk = contents;
                // Typing during the write is not saved.
                if (loaded !== file || model.getVersionId() !== savedVersion)
                  return;
                setDirty(false);
                notice.clear();
              },
            );
          }),
        )
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() => notice.report('save', error)),
          ),
        ),
    );
  }

  return {
    element,
    open,
    refresh,

    setTheme(next) {
      theme = next;
      // `monaco.editor.setTheme` is global, not per-instance; applying it here
      // also re-themes the diff viewer, which is the desired behavior since
      // both follow the one host theme.
      if (monaco) applyMonacoTheme(monaco, next, document.body);
    },

    layout() {
      // Monaco cannot measure a display:none container, so a tab that was
      // hidden when its content loaded renders at 0×0 until this runs.
      editor?.layout();
    },

    hasUnsavedChanges: () => dirty,
    // A plain save never overwrites: only the conflict notice's answer does.
    save: () => save(),

    dispose() {
      disposed = true;
      disposeCommandTooltips();
      runtime.runFork(Scope.close(scope, Exit.void));
      editor?.dispose();
      editor = undefined;
      loaded?.model.dispose();
      loaded = undefined;
    },
  };
}
