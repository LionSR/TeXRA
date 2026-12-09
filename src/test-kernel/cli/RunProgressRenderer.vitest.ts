import { layer } from '@effect/vitest';
import {
  Effect,
  Fiber,
  Exit,
  Logger,
  Schedule,
  Schema,
  Scope,
  Stream,
  type Context,
} from 'effect';
import { expect } from 'vitest';
import {
  AgentConfigSchema,
  RunIdSchema,
  type RunId,
} from '@texra-ai/worldline/schemas';
import { DatabaseReadFailed } from '@texra-ai/worldline';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { createCliRuntimeHost } from '@cli/runtime/headless/cliPresentationHost';
import { attachCliSessionProgressProjection } from '@cli/runtime/headless/sessionProgressSubscription';
import { createTestCliContext } from '@test/cli/fixtures/cliContext';
import { spyOnStreamWrite } from '@test/cli/fixtures/streamWriteSpy';
import { runStart } from '@test/support/sessionRows';
import { holdTestRun, publishTestRows } from '@test/support/sessionTestUtils';
import {
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';

/** Let the session's fibers catch up with what was just published: a few
 *  turns of the event loop cover the stream pipeline. */
async function catchUp(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
/** A run on a real session: its `run.start`, the config the view reads the
 *  inputs from, and the RUNNING transition. */
const publishRun = (
  session: Context.Context<SessionServices>,
  runId: RunId,
) => {
  const agent = 'polish';
  const aggregateId = runId;
  // One batch, so the renderer's first view of the run already holds its
  // inputs and its running phase.
  return publishTestRows(session, [
    runStart(runId, {
      identity: { kind: 'agent', agent },
      takesFollowUps: true,
    }),
    {
      type: 'run.config',
      aggregateId,
      config: Schema.decodeUnknownSync(AgentConfigSchema)({
        label: agent,
        model: 'deepseek/deepseek-v4-flash',
        inputFiles: ['paper.tex'],
        contextFiles: [],
        mediaFiles: [],
        memories: [],
        instruction: '',
        workingDirectory: '/tmp/project',
      }),
    },
    { type: 'run.activate', aggregateId },
    // The first step of the loop: what clears the activation's starting
    // substate, so the live line reads the plain running phase. A workflow
    // run's first turn is its first round.
    {
      type: 'run.position',
      aggregateId,
      payload: { at: 'turn.begin', turn: 1 },
    },
  ]);
};

/** What `action` writes to `stream`; `action` reads it as it grows. */
function captureStreamWrites<E, R>(
  stream: NodeJS.WriteStream,
  action: (written: () => string) => Effect.Effect<unknown, E, R>,
): Effect.Effect<string, E, R> {
  let output = '';
  return Effect.acquireUseRelease(
    Effect.sync(() =>
      spyOnStreamWrite(stream, (chunk) => {
        output += chunk;
      }),
    ),
    () => action(() => output),
    (spy) => Effect.sync(() => spy.mockRestore()),
  ).pipe(Effect.map(() => output));
}

const decodeRecord = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, Schema.Unknown),
);

function ndjsonRecords(output: string): Record<string, unknown>[] {
  return output
    .trim()
    .split('\n')
    .map((line) => decodeRecord(JSON.parse(line)));
}

const decodeRunId = Schema.decodeUnknownSync(RunIdSchema);

// Live clock: the renderer paints on real event-loop turns.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'CLI run progress renderer',
  (it) => {
    // A session of its own per case.
    it.layer(TestSession.layer(), { buildPerTest: true })((it) => {
      it.effect(
        'writes human progress to stderr without polluting json stdout',
        () =>
          Effect.gen(function* () {
            const line = 'polish paper.tex · 0s';
            let stderr = '';
            const stdout = yield* captureStreamWrites(process.stdout, () =>
              Effect.gen(function* () {
                stderr = yield* captureStreamWrites(process.stderr, (written) =>
                  Effect.gen(function* () {
                    const session = yield* TestSession;
                    const handle = yield* sessionHandleOf(session);
                    const host = createCliRuntimeHost(
                      createTestCliContext({
                        mode: 'interactive',
                        outputFormat: 'json',
                        stderrIsTty: true,
                        stdoutColorEnabled: true,
                        stderrColorEnabled: false,
                      }),
                    );
                    const scope = yield* Scope.make();
                    const runId = decodeRunId('d4d4d4');
                    yield* host
                      .attachRunProgressRenderer(session, runId)
                      .pipe(Scope.provide(scope));
                    // The rows land once this process holds the run, as a
                    // launch's do: forked behind the hold's start, and
                    // joined so a refused batch fails the case.
                    const published = yield* Effect.forkChild(
                      publishRun(handle, runId),
                    );
                    yield* holdTestRun(handle, runId);
                    yield* Fiber.join(published);
                    // Painted once the renderer's fiber sees the running
                    // view, as many event-loop turns later as Effect's
                    // scheduling takes.
                    yield* Effect.sync(() => written().includes(line)).pipe(
                      Effect.repeat({
                        until: (painted) => painted,
                        schedule: Schedule.spaced('10 millis'),
                      }),
                      Effect.timeoutOrElse({
                        duration: '2 seconds',
                        orElse: () =>
                          Effect.die(
                            new Error(
                              'The run progress line was never painted.',
                            ),
                          ),
                      }),
                    );
                    yield* Scope.close(scope, Exit.void);
                    yield* host.close();
                  }),
                );
              }),
            );

            expect(stderr).toContain(line);
            expect(stdout).toBe('');
          }),
      );

      it.effect(
        'writes projected subagent progress records to stdout in ndjson mode',
        () =>
          Effect.gen(function* () {
            const parentId = decodeRunId('a1a1a1');
            const childRunId = decodeRunId('b1b1b1');
            const output = yield* captureStreamWrites(process.stdout, () =>
              Effect.gen(function* () {
                const session = yield* TestSession;
                const handle = yield* sessionHandleOf(session);
                // The child list is the view's: the parent's `childIds` and
                // the child's own row, derived beside the line that applied
                // them. Both runs land in one batch, so the projection's
                // first sight of the parent already holds its child.
                yield* attachCliSessionProgressProjection(session);
                yield* publishTestRows(handle, [
                  runStart(parentId, { takesFollowUps: true }),
                  runStart(childRunId, {
                    identity: { kind: 'agent', agent: 'review' },
                    parent: { id: parentId, call: null },
                  }),
                ]);
                yield* holdTestRun(handle, childRunId);
                yield* Effect.promise(() => catchUp());
              }).pipe(Effect.scoped),
            );

            const records = ndjsonRecords(output).filter(
              (record) => record.event === 'run.children',
            );

            expect(records).toEqual([
              expect.objectContaining({
                kind: 'progress',
                event: 'run.children',
                // The row carries the child's run id and identity under
                // their own names; `ready` is the view's phase before the
                // activation lands.
                payload: {
                  runId: parentId,
                  children: [
                    {
                      childRunId,
                      agentName: 'review',
                      identity: { kind: 'agent', agent: 'review' },
                      status: 'ready',
                    },
                  ],
                },
                contract: 3,
              }),
            ]);
          }),
      );

      it.effect(
        'says why ndjson progress stopped and still detaches when the store read fails',
        () =>
          Effect.gen(function* () {
            const warnings: string[] = [];
            const captured = Logger.make(({ logLevel, message }) => {
              if (logLevel === 'Warn') warnings.push(String(message));
            });
            const session = yield* TestSession;
            const failing = {
              view: {
                ...session.view,
                events: () =>
                  Stream.fail(
                    new DatabaseReadFailed({
                      path: 'texra.project-v1.db',
                      cause: new Error('disk I/O error'),
                    }),
                  ),
              },
            };
            const handle = yield* sessionHandleOf(session);
            // A row committed after attach: the detach waits for the tail
            // to reach it, and the tail has stopped. The detach is a
            // finalizer, so a hang there is the case's own timeout.
            yield* Effect.gen(function* () {
              yield* attachCliSessionProgressProjection(failing);
              yield* publishTestRows(handle, [runStart(decodeRunId('e5e5e5'))]);
            }).pipe(Effect.scoped, Effect.provide(Logger.layer([captured])));
            expect(warnings.join('\n')).toMatch(/disk I\/O error/);
          }),
      );
    });
  },
);
