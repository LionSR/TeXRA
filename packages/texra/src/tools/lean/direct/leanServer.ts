/**
 * One Lean LSP server (`lake env lean --server`) for a workspace root, alive
 * for the scope it is made in. A spawn failure or early death fails the start
 * with {@link LeanFailed}, keeping the errno for the pool's file-table retry.
 * A file is opened on the first request that touches it.
 */

import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  Clock,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Option,
  type PlatformError,
  Result,
  Schema,
  type Scope,
  Stream,
  SubscriptionRef,
} from 'effect';
import { ChildProcess, type ChildProcessSpawner } from 'effect/process';

import { inheritedEnv } from '@texra-ai/worldline/node';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import {
  connectJsonRpcProcess,
  type JsonRpcConnectionDisposed,
  type JsonRpcRequestError,
  withLogChannel,
  type PerKeyLane,
  withPerKeyLane,
} from '@texra-ai/worldline/plugins';
import type { GenericDiagnostic } from '@texra/tools/diagnosticFormatting';
import type { LeanServerInfo } from '../leanServerInfo';
import {
  declaredAxioms,
  LeanFailed,
  LspRangeSchema,
  type FetchDiagnosticsResult,
} from '../leanTypes';

const LOG_CHANNEL = 'lean.direct';

const LspDiagnosticSchema = Schema.Struct({
  range: LspRangeSchema,
  message: Schema.String,
  // LSP `DiagnosticSeverity`: Error=1, Warning=2, Information=3, Hint=4.
  severity: Schema.optional(Schema.Literals([1, 2, 3, 4])),
});

/** `textDocument/publishDiagnostics` as the server sends it. */
const LspPublishDiagnosticsSchema = Schema.Struct({
  uri: Schema.String,
  version: Schema.optional(Schema.NullOr(Schema.Int)),
  diagnostics: Schema.Array(LspDiagnosticSchema),
});
type LspPublishDiagnosticsParams = typeof LspPublishDiagnosticsSchema.Type;
const decodePublishDiagnostics = Schema.decodeUnknownResult(
  LspPublishDiagnosticsSchema,
);

/**
 * Lean's `$/lean/fileProgress` notification: the ranges of the document
 * version still being elaborated. `kind` 1 (or absent) is processing, 2 a
 * fatal error that will not finish; nothing processing means elaborated.
 */
const LeanFileProgressSchema = Schema.Struct({
  textDocument: Schema.Struct({ uri: Schema.String, version: Schema.Finite }),
  processing: Schema.Array(
    Schema.Struct({
      range: LspRangeSchema,
      kind: Schema.optional(Schema.Finite),
    }),
  ),
});
type LeanFileProgressParams = typeof LeanFileProgressSchema.Type;
const decodeFileProgress = Schema.decodeUnknownResult(LeanFileProgressSchema);

const HANDSHAKE_TIMEOUT = Duration.millis(15_000);
const SHUTDOWN_TIMEOUT = Duration.millis(2_000);
const DIAGNOSTICS_WAIT = Duration.millis(10_000);
const DIAGNOSTICS_QUIET_WINDOW = Duration.millis(400);

/** Each call fails with `LeanFailed`, worded for the model: a file it could
 *  not read, Lean's answer to a request, or the server's end under the
 *  call. */
export interface LeanServer {
  /** The server's line on the Tools dashboard. */
  readonly info: Effect.Effect<LeanServerInfo>;
  /**
   * Open the file (if needed) and wait for Lean to elaborate it. `complete`
   * is false when the wait ended first: the diagnostics are those so far.
   */
  readonly diagnostics: (
    absolutePath: string,
  ) => Effect.Effect<FetchDiagnosticsResult, LeanFailed>;
  /**
   * Open the file (if needed), wait for Lean to elaborate it, and send a
   * position-scoped LSP request. Position requests like `$/lean/plainGoal`
   * return stale data if the elaborator hasn't finished.
   */
  readonly requestElaborated: (
    absolutePath: string,
    line: number,
    column: number,
    method: string,
  ) => Effect.Effect<unknown, LeanFailed>;
  /** Drop the cached open state and re-open with fresh contents. */
  readonly restartFile: (
    absolutePath: string,
  ) => Effect.Effect<void, LeanFailed>;
}

/** What Lean has said about the open version of a file. */
interface FileState {
  readonly version: number;
  /** What Lean was sent, compared with the file on disk at each request. */
  readonly text: string;
  readonly axioms: readonly string[];
  /** Absent until Lean publishes diagnostics for this version. */
  readonly diagnostics?: GenericDiagnostic[];
  /** Lean's last `$/lean/fileProgress` for this version, if it sent one. */
  readonly progress: 'unreported' | 'processing' | 'elaborated';
}

type ServerEnd =
  | { readonly status: 'stopped' }
  | {
      readonly status: 'error';
      readonly message: string;
      readonly cause?: unknown;
    };

/** Why the server ended, as the connection's close and a call read it. */
function endMessage(end: ServerEnd): string {
  return end.status === 'error' ? end.message : 'Server exited with code 0';
}

function stopped(reason: string, cause: unknown): LeanFailed {
  return new LeanFailed({
    message: `The Lean server stopped: ${reason}`,
    cause,
  });
}

function requestFailure(
  error: JsonRpcRequestError | JsonRpcConnectionDisposed,
): LeanFailed {
  return error._tag === 'JsonRpcRequestError'
    ? new LeanFailed({ message: error.message, cause: error })
    : stopped(error.message, error);
}

function describeEnd(
  result: Result.Result<
    ChildProcessSpawner.ExitCode,
    PlatformError.PlatformError
  >,
): ServerEnd {
  if (Result.isSuccess(result)) {
    return result.success === 0
      ? { status: 'stopped' }
      : {
          status: 'error',
          message: `Server exited with code ${result.success}`,
        };
  }
  const { reason } = result.failure;
  return {
    status: 'error',
    message: `Server ended: ${reason.description ?? result.failure.message}`,
    cause: reason.cause,
  };
}

export const makeLeanServer = (
  root: string,
): Effect.Effect<
  LeanServer,
  LeanFailed,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Scope.Scope
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const startedAt = yield* Clock.currentTimeMillis;
    const openFiles = new Map<
      string,
      SubscriptionRef.SubscriptionRef<FileState>
    >();

    // `inheritedEnv` leaves no provider key for an elaborated `#eval` to
    // print into a diagnostic.
    const handle = yield* ChildProcess.make(
      'lake',
      ['env', 'lean', '--server'],
      {
        cwd: root,
        env: yield* inheritedEnv,
        extendEnv: false,
        forceKillAfter: SHUTDOWN_TIMEOUT,
      },
    ).pipe(
      Effect.mapError(
        (error) =>
          new LeanFailed({
            message: `Failed to spawn 'lake env lean --server': ${toErrorMessage(error)}`,
            cause: error,
          }),
      ),
    );

    const handlePublishDiagnostics = Effect.fn('handlePublishDiagnostics')(
      function* (params: LspPublishDiagnosticsParams) {
        const absolute = yield* fileUriToPath(params.uri);
        const file = absolute && openFiles.get(absolute);
        if (!file) return;
        // A report that omits its version still applies to the open file.
        yield* SubscriptionRef.updateSome(file, (state) =>
          params.version == null || state.version === params.version
            ? Option.some({
                ...state,
                diagnostics: params.diagnostics.map(toLeanDiagnostic),
              })
            : Option.none(),
        );
      },
    );

    const handleFileProgress = Effect.fn('handleFileProgress')(function* (
      params: LeanFileProgressParams,
    ) {
      const absolute = yield* fileUriToPath(params.textDocument.uri);
      const file = absolute && openFiles.get(absolute);
      if (!file) return;
      const progress: FileState['progress'] = params.processing.some(
        (range) => (range.kind ?? 1) === 1,
      )
        ? 'processing'
        : 'elaborated';
      yield* SubscriptionRef.updateSome(file, (state) =>
        // Neither another range still being processed nor a report on an
        // old version changes what a waiter is waiting for.
        state.version === params.textDocument.version &&
        state.progress !== progress
          ? Option.some({ ...state, progress })
          : Option.none(),
      );
    });

    /** A notification the server sent in a shape LSP does not define. */
    const ignoreMalformed = (method: string) => (error: Schema.SchemaError) =>
      Effect.logWarning(
        `[${root}] Ignored a malformed ${method} notification: ${error.message}`,
      ).pipe(withLogChannel(LOG_CHANNEL));

    // The connection closes with the server's end as its reason once the
    // server is gone, and `exited` holds that end from then on.
    const { connection: rpc, exited } = yield* connectJsonRpcProcess(handle, {
      framing: 'content-length',
      stderrTailLimit: 4096,
      onStderr: (text) =>
        Effect.logWarning(`[${root}] ${text.trimEnd()}`).pipe(
          withLogChannel(LOG_CHANNEL),
        ),
      drainTimeout: SHUTDOWN_TIMEOUT,
      end: Effect.fnUntraced(function* (exit, tail) {
        const end = describeEnd(exit);
        yield* Effect.logInfo(
          `lake env lean --server ended (${end.status === 'error' ? end.message : 'exit code 0'}) at ${root}${tail ? `\n${tail}` : ''}`,
        ).pipe(withLogChannel(LOG_CHANNEL));
        return endMessage(end);
      }),
      onNotification: (method, params) => {
        switch (method) {
          case 'textDocument/publishDiagnostics':
            return Result.match(decodePublishDiagnostics(params), {
              onSuccess: handlePublishDiagnostics,
              onFailure: ignoreMalformed(method),
            });
          case '$/lean/fileProgress':
            return Result.match(decodeFileProgress(params), {
              onSuccess: handleFileProgress,
              onFailure: ignoreMalformed(method),
            });
          case 'window/logMessage':
            return Effect.logDebug(`[${root}] ${method}`).pipe(
              Effect.annotateLogs({ data: params }),
              withLogChannel(LOG_CHANNEL),
            );
          case 'window/showMessage':
            return Effect.logInfo(`[${root}] ${method}`).pipe(
              Effect.annotateLogs({ data: params }),
              withLogChannel(LOG_CHANNEL),
            );
          default:
            return Effect.void;
        }
      },
    });

    const ended = Effect.map(Deferred.await(exited), describeEnd);
    // Fails once the server has ended. The cause is kept: the pool's
    // file-table retry matches EMFILE/ENFILE on an end before `initialize`.
    const serverEnded = ended.pipe(
      Effect.flatMap((end) =>
        Effect.fail(
          stopped(
            endMessage(end),
            end.status === 'error' ? end.cause : undefined,
          ),
        ),
      ),
    );
    yield* rpc
      .request('initialize', {
        processId: process.pid,
        clientInfo: { name: 'texra-direct-lsp' },
        rootUri: pathToUri(root),
        workspaceFolders: [{ uri: pathToUri(root), name: path.basename(root) }],
        capabilities: {
          textDocument: {
            synchronization: { didSave: false, willSave: false },
            hover: { contentFormat: ['plaintext', 'markdown'] },
            publishDiagnostics: {},
          },
          workspace: {},
        },
      })
      .pipe(
        Effect.mapError(requestFailure),
        Effect.raceFirst(serverEnded),
        Effect.timeoutOrElse({
          duration: HANDSHAKE_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new LeanFailed({ message: 'Lean LSP initialize timeout' }),
            ),
        }),
      );
    yield* rpc.notify('initialized', {});

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* Effect.logInfo(`Stopping Lean server at ${root}`).pipe(
          withLogChannel(LOG_CHANNEL),
        );
        yield* rpc.request('shutdown').pipe(
          Effect.timeoutOrElse({
            duration: SHUTDOWN_TIMEOUT,
            orElse: () =>
              Effect.logDebug(
                `[${root}] shutdown request timed out after ${Duration.format(SHUTDOWN_TIMEOUT)}`,
              ).pipe(withLogChannel(LOG_CHANNEL)),
          }),
          Effect.catch((error) =>
            Effect.logDebug(
              `[${root}] shutdown request failed: ${toErrorMessage(error)}`,
            ).pipe(withLogChannel(LOG_CHANNEL)),
          ),
        );
        yield* rpc.notify('exit');
        yield* handle
          .kill()
          .pipe(
            Effect.catch((error) =>
              Effect.logDebug(`[${root}] kill failed: ${error.message}`).pipe(
                withLogChannel(LOG_CHANNEL),
              ),
            ),
          );
        // The end watcher closes the connection with the exit as its reason;
        // wait for it so a caller sees the server fully ended, bounded like
        // every other step of the protocol.
        yield* Effect.timeoutOption(ended, SHUTDOWN_TIMEOUT);
      }).pipe(Effect.withSpan('LeanServer.shutdown')),
    );

    /** Fails with the server's end once it has ended. */
    const requireRunning = Effect.flatMap(Deferred.isDone(exited), (done) =>
      done ? serverEnded : Effect.void,
    );

    /**
     * One writer per file for `openFiles` and the server's document stream:
     * two runs opening one file at once would both send `didOpen` at the same
     * version.
     */
    const fileLanes = new Map<string, PerKeyLane>();

    /**
     * The file as it is on disk now, open at the server: nothing is sent
     * when Lean holds that text, unless `reopen` asks for its imports to be
     * read again. A file already open is closed and opened one past its last
     * version, so a progress report on the old version is not read as the
     * new one's.
     */
    const openFile = Effect.fn('LeanServer.openFile')(
      function* (absolute: string, reopen: boolean) {
        yield* requireRunning;
        // The process FileSystem is unrooted: it reads the bytes lean sees.
        const text = yield* fs.readFileString(absolute).pipe(
          Effect.mapError(
            (cause) =>
              new LeanFailed({
                message: `Failed to read ${absolute}: ${cause.message}`,
                cause,
              }),
          ),
        );
        // Re-check after the read: the server may have ended meanwhile.
        yield* requireRunning;
        const opened = openFiles.get(absolute);
        const previous = opened && (yield* SubscriptionRef.get(opened));
        if (opened && previous?.text === text && !reopen) return opened;
        const version = (previous?.version ?? 0) + 1;
        const state: FileState = {
          version,
          text,
          axioms: declaredAxioms(text),
          progress: 'unreported',
        };
        const file = opened ?? (yield* SubscriptionRef.make(state));
        if (opened) {
          yield* SubscriptionRef.set(opened, state);
          yield* rpc.notify('textDocument/didClose', {
            textDocument: { uri: pathToUri(absolute) },
          });
        } else openFiles.set(absolute, file);
        yield* rpc.notify('textDocument/didOpen', {
          textDocument: {
            uri: pathToUri(absolute),
            languageId: 'lean4',
            version,
            text,
          },
        });
        return file;
      },
      (effect, absolute) => effect.pipe(withPerKeyLane(fileLanes, absolute)),
    );

    /**
     * Open the file and wait for Lean to elaborate it. Each update, including
     * a reopen, cancels the previous wait for a quiet interval. Only a server
     * that reports diagnostics without progress can finish by being quiet.
     */
    const openElaborated = Effect.fn('LeanServer.openElaborated')(function* (
      absolute: string,
    ) {
      const file = yield* openFile(absolute, false);
      let state = yield* SubscriptionRef.get(file);
      if (state.progress !== 'elaborated') {
        yield* SubscriptionRef.changes(file).pipe(
          Stream.switchMap(({ progress, diagnostics }) => {
            if (progress === 'elaborated') return Stream.succeed(undefined);
            if (progress === 'unreported' && diagnostics !== undefined)
              return Stream.fromEffect(Effect.sleep(DIAGNOSTICS_QUIET_WINDOW));
            return Stream.empty;
          }),
          Stream.runHead,
          Effect.raceFirst(serverEnded),
          Effect.timeoutOption(DIAGNOSTICS_WAIT),
          Effect.withSpan('LeanServer.waitForElaboration'),
        );
        state = yield* SubscriptionRef.get(file);
      }
      yield* requireRunning;
      return state;
    });

    const diagnostics = Effect.fn('LeanServer.diagnostics')(function* (
      absolute: string,
    ) {
      const state = yield* openElaborated(absolute);
      return {
        diagnostics: state.diagnostics ?? [],
        complete: state.progress === 'elaborated',
        axioms: state.axioms,
      };
    });

    const requestElaborated = Effect.fn('LeanServer.requestElaborated')(
      function* (
        absolute: string,
        line: number,
        column: number,
        method: string,
      ) {
        yield* openElaborated(absolute);
        return yield* rpc
          .request(method, {
            textDocument: { uri: pathToUri(absolute) },
            position: { line, character: column },
          })
          .pipe(Effect.mapError(requestFailure));
      },
    );

    const restartFile = (absolute: string) =>
      Effect.asVoid(openFile(absolute, true));

    const info = Effect.gen(function* (): Effect.fn.Return<LeanServerInfo> {
      const workspaceRoot = root;
      if (!(yield* Deferred.isDone(exited)))
        return { workspaceRoot, status: 'running', startedAt };
      const end = yield* ended;
      return end.status === 'error'
        ? { workspaceRoot, status: end.status, errorMessage: end.message }
        : { workspaceRoot, status: end.status };
    });

    return { info, diagnostics, requestElaborated, restartFile };
  }).pipe(Effect.withSpan('LeanServer.make'));

const FROM_LSP_SEVERITY = { 1: 0, 2: 1, 3: 2, 4: 3 } as const;

function toLeanDiagnostic(
  d: typeof LspDiagnosticSchema.Type,
): GenericDiagnostic {
  return {
    // The LSP severity is the VS Code numeric severity (Error=0 … Hint=3)
    // that `GenericDiagnostic` uses, shifted by one: translate so Lean's
    // diagnostics format as the LaTeX ones do. Default to Error if absent.
    severity: FROM_LSP_SEVERITY[d.severity ?? 1],
    message: d.message,
    range: d.range,
  };
}

function pathToUri(absolute: string): string {
  return pathToFileURL(absolute).toString();
}

function fileUriToPath(uri: string): Effect.Effect<string | null> {
  if (!uri.startsWith('file://')) return Effect.succeed(null);
  // fileURLToPath throws on a malformed or non-local URI, which names no file
  // the server was sent.
  return Effect.sync(() => fileURLToPath(uri)).pipe(
    Effect.catchDefect((defect) =>
      Effect.logDebug(`Ignoring unmappable file URI ${uri}`).pipe(
        withLogChannel(LOG_CHANNEL),
        Effect.annotateLogs({ data: defect }),
        Effect.as(null),
      ),
    ),
  );
}
