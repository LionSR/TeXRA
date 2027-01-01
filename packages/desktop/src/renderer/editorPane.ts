// One file in a Monaco editor: open, read, edit, save. The file's reads and
// writes take its lane in turn, and a newer open interrupts an older one.

import {
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  type ManagedRuntime,
  Schema,
  Semaphore,
} from 'effect';

import { ensureError } from '@texra-ai/worldline/schemas';
import type { Theme } from '@texra/shared/ipc';
import { loadMonaco, type MonacoModule } from './monacoLoader';
import { applyMonacoTheme } from './monacoTheme';
import { monacoPresentationOptions } from './monacoOptions';
import { installMonacoCommandDescriptions } from './monacoCommandDescriptions';
import { monacoLanguageForPath } from '@ui/highlighting/languageForPath';

import { componentScope } from './componentScope';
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
   *  it holds). */
  writeFile(
    path: string,
    contents: string,
    base: string | null,
  ): Effect.Effect<'done' | 'changedOnDisk', EditorPaneError>;
  /** `hasUnsavedChanges` changed. */
  onDirtyChange(path: string): void;
  onError(error: unknown): void;
}

/** The editor of the workspace file at `path`, run in a scope of its own. */
export function createEditorPane(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  path: string,
  callbacks: EditorPaneCallbacks,
) {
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
  const noticeFailure = (action: Parameters<typeof notice.report>[0]) =>
    Effect.catch((error: EditorPaneError) =>
      Effect.sync(() => {
        notice.report(action, error);
        return undefined;
      }),
    );

  let monaco: MonacoModule | undefined;
  let editor: CodeEditor | undefined;
  let theme: Theme = 'dark';
  let loaded: LoadedFile | undefined;
  let dirty = false;
  /** A read or a save is writing the model: its change is not an edit. */
  let syncing = false;
  /** One read or write at a time: a read never lands between a save's write
   *  and its bookkeeping, and each save's base is what the last one wrote. */
  const lane = Semaphore.makeUnsafe(1);
  const {
    value: { opening, ensureEditor },
    logDefect,
    run,
    dispose: closeScope,
  } = componentScope(
    runtime,
    callbacks.onError,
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
              automaticLayout: true,
              // Papers have paragraph-length lines.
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
        ensureEditor,
      };
    }),
  );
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
          created.onDidChangeContent(() => {
            if (!syncing && !dirty) setDirty(true);
          });
          loaded = { model: created, disk: contents };
          return created;
        });
      }),
    );
  }

  /** Re-read a model that has no edits. Run on the file's lane. */
  function syncClean(file: LoadedFile): Effect.Effect<void, EditorPaneError> {
    if (dirty) return Effect.void;
    const version = file.model.getVersionId();
    return Effect.map(callbacks.readFile(path), (contents) => {
      // Typing while the read was in flight is newer than it, and a read not
      // used leaves an earlier failed save's notice up.
      if (dirty || file.model.getVersionId() !== version) return;
      notice.clear();
      // A clean model already represents this disk text, even when Monaco
      // normalized its line endings or removed a byte order mark.
      if (file.disk !== contents) setClean(file, contents);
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
        .pipe(noticeFailure('reload')),
    );
  }

  /** Shows the file: read from disk the first time, and brought up to date
   *  with disk afterwards while it has no edits. */
  function open(): Promise<void> {
    return run(
      FiberHandle.run(
        opening,
        logDefect(
          Effect.gen(function* () {
            const made = yield* ensureEditor.pipe(noticeFailure('load'));
            if (!made) return;
            const model = yield* currentModel(made.monaco);
            if (made.editor.getModel() !== model) made.editor.setModel(model);
            notice.clear();
          }).pipe(noticeFailure('open')),
        ),
      ).pipe(Effect.flatMap(Fiber.await), Effect.asVoid),
    );
  }

  /** Re-reads the file from disk while it has no edits. */
  function refresh(): Promise<void> {
    return run(
      lane
        .withPermit(
          Effect.suspend(() => (loaded ? syncClean(loaded) : Effect.void)),
        )
        .pipe(
          // The editor keeps the last version read, which a later save would
          // write over the file.
          noticeFailure('reload'),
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
        .pipe(noticeFailure('save')),
    );
  }

  return {
    element,
    open,
    refresh,

    setTheme(next: Theme): void {
      theme = next;
      if (monaco) applyMonacoTheme(monaco, next, document.body);
    },

    /** Monaco cannot measure a hidden container: call this once it shows. */
    layout: () => editor?.layout(),

    hasUnsavedChanges: () => dirty,
    // A plain save never overwrites: only the conflict notice's answer does.
    save: () => save(),

    dispose(): void {
      disposeCommandTooltips();
      closeScope();
      editor?.dispose();
      editor = undefined;
      loaded?.model.dispose();
      loaded = undefined;
    },
  };
}
