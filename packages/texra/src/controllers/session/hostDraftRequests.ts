/** Shared draft operations and the process recorder's originating request. */
import { Buffer } from 'node:buffer';

import {
  Cause,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Latch,
  Option,
  Stream,
  SubscriptionRef,
} from 'effect';
import type { Scope } from 'effect';
import { MODEL_CONFIGS } from '@texra-ai/llm';
import { transcribeAudio } from '@texra-ai/llm/node';

import { type WorkspaceRoots } from '@texra-ai/worldline';
import { ownKeyCredential } from '@texra-ai/worldline/host';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { HostOutcome } from '@texra/shared/session/sessionFrames';
import { polishTextWithAI } from '@texra/controllers/session/draftPolish';
import {
  recordingsDir,
  startRecording,
  validateRecordingFile,
} from '@texra/controllers/session/audio';
import {
  savePastedImageBuffer,
  sweepStaleFiles,
  type PastedImageSaveFailed,
} from '@texra/utils/files/pastedImageUtils';
import {
  Secrets,
  withLogChannel,
  type StorageFs,
  AppState,
} from '@texra-ai/worldline/plugins';
import { Cancelled, Rejected } from '@texra-ai/worldline/schemas';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const CHANNEL = 'HostDraftRequests';

type DraftRequest = Extract<
  HostCommand,
  { kind: 'record' | 'polish' | 'savePastedImage' }
>;

interface ActiveTake {
  readonly stopped: Latch.Latch;
  readonly session: string;
  readonly target: HostSnapshot['recordingTarget'];
}

/** One recorder per process. The attachment that made the request owns
 * its take, from microphone startup through transcription. */
export class HostDraftRequests {
  static readonly make = Effect.map(
    SubscriptionRef.make<ActiveTake | undefined>(undefined),
    (active) => new HostDraftRequests(active),
  );

  private readonly active: SubscriptionRef.SubscriptionRef<
    ActiveTake | undefined
  >;
  private constructor(
    active: SubscriptionRef.SubscriptionRef<ActiveTake | undefined>,
  ) {
    this.active = active;
  }

  /** Only windows on the recording's project see its start and stop. */
  recordingFor(
    session: string,
  ): Stream.Stream<HostSnapshot['recordingTarget']> {
    return SubscriptionRef.changes(this.active).pipe(
      Stream.map((state) => (state?.session === session ? state.target : null)),
      Stream.changes,
    );
  }

  /** The originating attachment may close before the host starts a queued request. */
  readonly handle = Effect.fn('HostDraftRequests.handle')(function* (
    this: HostDraftRequests,
    roots: WorkspaceRoots,
    request: DraftRequest,
    owner: Scope.Scope,
  ): Effect.fn.Return<
    HostOutcome,
    Rejected | Cancelled | PastedImageSaveFailed,
    | AppState
    | Secrets
    | FileSystem.FileSystem
    | StorageFs
    | ChildProcessSpawner
    // The polish's helper call: its model, client, usage log and retry gate.
    | Effect.Services<ReturnType<typeof polishTextWithAI>>
  > {
    switch (request.kind) {
      case 'polish': {
        const text = yield* polishTextWithAI(request.text, roots).pipe(
          Effect.mapError((error) => new Rejected({ reason: error.message })),
        );
        return { kind: 'text', text };
      }
      case 'savePastedImage':
        return {
          kind: 'savedImage',
          path: yield* savePastedImageBuffer(
            Buffer.from(request.base64, 'base64'),
            request.fileName,
          ),
        };
      case 'record': {
        if (request.action.kind === 'stop') {
          // A queued stop from a closed view or a different project
          // must not reach the recording that replaced its own.
          yield* SubscriptionRef.updateSomeEffect(this.active, (state) => {
            if (owner.state._tag === 'Closed')
              return Effect.fail(new Cancelled());
            if (state?.target == null || state.session !== roots.storage)
              return Effect.succeed(Option.none());
            return Effect.as(
              state.stopped.open,
              Option.some({ ...state, target: null }),
            );
          }).pipe(Effect.uninterruptible);
          return { kind: 'done' };
        }
        const fiber = yield* Effect.forkIn(
          this.start(roots, request.action.target, owner),
          owner,
          { startImmediately: true },
        );
        const exit = yield* Fiber.await(fiber);
        if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause))
          return yield* new Cancelled();
        return yield* exit;
      }
    }
  });

  private readonly start = Effect.fn('HostDraftRequests.start')(function* (
    this: HostDraftRequests,
    roots: WorkspaceRoots,
    target: string,
    owner: Scope.Scope,
  ) {
    const stopped = yield* Latch.make();
    return yield* Effect.acquireUseRelease(
      SubscriptionRef.modifyEffect(this.active, (active) =>
        Effect.gen(function* () {
          if (owner.state._tag === 'Closed') return yield* new Cancelled();
          if (active)
            return yield* new Rejected({
              reason: 'A recording is already in progress.',
            });
          // Reserve the recorder during setup, but don't show a live mic yet.
          return [
            undefined,
            { stopped, session: roots.storage, target: null },
          ] as const;
        }),
      ),
      () => this.runTake(roots, { stopped, session: roots.storage, target }),
      () => SubscriptionRef.set(this.active, undefined),
    );
  });

  /** Another view of this project can stop the take. Start receives its text. */
  private readonly runTake = Effect.fn('HostDraftRequests.take')(function* (
    this: HostDraftRequests,
    roots: WorkspaceRoots,
    take: ActiveTake,
  ): Effect.fn.Return<
    HostOutcome,
    Rejected,
    Secrets | FileSystem.FileSystem | ChildProcessSpawner
  > {
    const reject = (error: { message: string }) =>
      new Rejected({ reason: error.message });
    // Resolve once, before touching the microphone. Keep the credential
    // local to the take, out of the state shared by windows.
    const credential = yield* ownKeyCredential(
      roots,
      MODEL_CONFIGS['openai/gpt-4o-2024-11-20'],
    ).pipe(
      Effect.mapError((error) =>
        error.missingApiKey
          ? new Rejected({
              reason:
                'Dictation requires an OpenAI API key. Add one in Settings → Models → API keys.',
            })
          : reject(error),
      ),
    );
    const active = this.active;
    // Closing this scope stops sox and waits for its file before transcription.
    const captured = yield* Effect.scoped(
      Effect.gen(function* () {
        const recorder = yield* startRecording(roots).pipe(
          Effect.mapError(reject),
        );
        yield* SubscriptionRef.set(active, take);
        const unexpectedExit = recorder.handle.exitCode.pipe(
          Effect.match({
            onFailure: (error) => error.message,
            onSuccess: (code) => `sox exited with code ${code}`,
          }),
          Effect.flatMap((reason) =>
            Effect.fail(
              new Rejected({
                reason: `Recording stopped unexpectedly: ${reason}`,
              }),
            ),
          ),
          Effect.tapError((error) => Effect.logWarning(error.reason)),
        );
        yield* Effect.raceFirst(take.stopped.await, unexpectedExit);
        return recorder.path;
      }),
    );
    const recordingPath = yield* validateRecordingFile(captured).pipe(
      Effect.mapError(reject),
    );
    const text = yield* transcribeAudio(recordingPath, credential).pipe(
      Effect.tapError((error) =>
        Effect.logError(`Transcription failed: ${error.message}`),
      ),
      Effect.mapError(reject),
    );
    yield* sweepStaleFiles(yield* FileSystem.FileSystem, recordingsDir(roots));
    return { kind: 'text', text };
  }, withLogChannel(CHANNEL));
}
