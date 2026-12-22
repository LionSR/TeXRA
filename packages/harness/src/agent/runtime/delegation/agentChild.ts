/**
 * The child run an awaited `subagent`, `program` or `self()` call answers
 * from, and what its card and its result read of it.
 *
 * The child's own aggregate says what became of it: `run.start` is the
 * launch, and its `run.end` is its durable answer, which the model reads
 * and decides on. A call a process that exited cut short is not finished
 * from its child: it settles as outcome unknown, and the child is ended
 * with the same notice when its parent resumes (`leftoverChildren.ts`).
 *
 * A script's awaited call may also be answered by a completed call before
 * it with the same prompt, options and file bytes, and for a program the
 * same code (`reusable`).
 *
 * The call that waits for a child holds the wait to the time limit the call
 * named (`withinTime`). A spend cap is not the call's: it is recorded on the
 * child run at its start and held by the session (`spendCap.ts`).
 */

// Node imports
import { createHash } from 'node:crypto';

// Third-party imports
import {
  Context,
  type Deferred,
  Effect,
  FileSystem,
  Schema,
  Stream,
} from 'effect';

// Local imports
import type { RunToolCall, ScriptScope } from '@agent/runtime/RunCall';
import {
  RUN_OUTCOME,
  RunEndSchema,
  ToolError,
  type ToolResult,
} from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { requireRun, runViewOf } from '@shared/session/sessionView';
import { errorResult, type ToolAnswer } from '@tools/core/result';
import { normalizeStructuredOutputSchema } from '@tools/structuredOutput';
import { toErrorMessage } from '@utils/errors/errorMessage';

// Local file imports
import type { ChildRunEnd } from './childLaunch';

/** What a script's awaited call resolves to once its child completed: the
 *  output the child's end stored, its run, what it and the runs it started
 *  spent (`cost`) and what the calling run has spent in all (`spent`). */
export const ChildResultSchema = Schema.Struct({
  ...RunEndSchema.fields.output.fields,
  runId: Schema.String,
  outcome: Schema.Literal(RUN_OUTCOME.COMPLETED),
  cost: Schema.Finite,
  spent: Schema.Finite,
});

/** What a child call resolves to: {@link ChildResultSchema}, or for a child
 *  sent to the background its run, whose result arrives as a follow-up. */
export const ChildReturnsSchema = Schema.Union([
  ChildResultSchema,
  Schema.Struct({ runId: Schema.String }),
]);

/** A child call's answer: an error, or a result carrying
 *  {@link ChildReturnsSchema}'s value. */
type ChildAnswer = ToolAnswer<typeof ChildReturnsSchema.Encoded>;

/** Prints an awaited child's progress on its call's card, one line per
 *  phrase: transient text, never a row of the run. The child's own run is
 *  where its progress is kept. */
export const printSubagentProgress =
  (agentName: string, emit: (text: string) => void) =>
  (phrase: string): void =>
    emit(`Subagent '${agentName}' ${phrase}\n`);

/** The JSON Schema a child's structured output must match, from the `schema`
 *  its call named; a call that named none has none. */
export const childOutputSchema = (
  schema: Record<string, unknown> | null | undefined,
) =>
  schema == null
    ? Effect.undefined
    : Effect.try({
        try: () => normalizeStructuredOutputSchema(schema).jsonSchema,
        catch: (error) =>
          new ToolError(
            `\`schema\` is not a supported object-root JSON Schema: ${toErrorMessage(error)}`,
          ),
      });

/** Most children one script may launch, by `subagent()` and `self()` together. */
const AGENT_CALL_LIMIT = 1000;

/** The key of the children a script has launched (`ScriptScope.shared`). */
const AgentLaunches = Context.Service<Deferred.Deferred<{ count: number }>>(
  '@texra-ai/worldline/agent/AgentLaunches',
);

/**
 * Counts the child `script` is about to launch, or returns the error result
 * once it has launched `AGENT_CALL_LIMIT`. Called just before a launch: a
 * reused or rejected call launches none.
 */
export const countLaunch = (
  script: ScriptScope,
  name: string,
): Effect.Effect<Extract<ToolResult, { status: 'error' }> | null> =>
  Effect.map(
    script.shared(
      AgentLaunches,
      Effect.sync(() => ({ count: 0 })),
    ),
    (launches) => {
      if (launches.count >= AGENT_CALL_LIMIT)
        return errorResult(
          `A script may launch at most ${AGENT_CALL_LIMIT} agents; '${name}' did not run.`,
          { name: 'CallLimit' },
        );
      launches.count += 1;
      return null;
    },
  );

/** The call's `timeoutMs` passed: interrupting the wait stopped the child. */
class AgentTimedOut extends Schema.TaggedError<AgentTimedOut>()(
  'AgentTimedOut',
  { timeoutMs: Schema.Number },
) {}

/**
 * `work`, the wait for a child, under its call's time limit: how long the
 * call waits, so it belongs to the wait and not to the child. Past it the
 * wait is interrupted, which stops the child.
 */
export const withinTime = <E, R>(
  timeoutMs: number | null | undefined,
  work: Effect.Effect<ChildRunEnd, E, R>,
): Effect.Effect<ChildRunEnd, E | AgentTimedOut, R> =>
  timeoutMs == null
    ? work
    : Effect.timeoutOrElse(work, {
        duration: timeoutMs,
        orElse: () => Effect.fail(new AgentTimedOut({ timeoutMs })),
      });

/** A child's run failed the call: its wait passed the call's time limit
 *  ({@link withinTime}), or it ended without an answer; each under the
 *  name a script catches. */
export function failedResult(
  agentName: string,
  error: Error,
): Extract<ToolResult, { status: 'error' }> {
  if (error instanceof AgentTimedOut)
    return errorResult(
      `'${agentName}' did not finish within ${error.timeoutMs} ms; its run was stopped.`,
      { name: 'TimedOut', summary: `'${agentName}' timed out` },
    );
  return errorResult(toErrorMessage(error), {
    name: 'AgentFailed',
    summary: `'${agentName}' failed`,
  });
}

/** The bytes behind a script call's files, hashed for its reuse key. */
export const fingerprint = Effect.fn('agent.fingerprint')(function* (
  paths: readonly (readonly string[])[],
) {
  const fs = yield* FileSystem.FileSystem;
  const hash = createHash('sha256');
  // Up to 8 files read at once, hashed in the original order as each
  // arrives, so only those few are held in memory, never the whole set.
  yield* Stream.fromIterable(
    paths.flatMap((files, group) =>
      files.map((file, index) => ({ group, index, file })),
    ),
  ).pipe(
    Stream.mapEffect(
      ({ group, index, file }) =>
        Effect.map(fs.readFile(file), (bytes) => ({ group, index, bytes })),
      { concurrency: 8 },
    ),
    Stream.runForEach(({ group, index, bytes }) =>
      Effect.sync(() => {
        hash.update(`${group}\0${index}\0${bytes.length}\0`);
        hash.update(bytes);
      }),
    ),
  );
  return hash.digest('hex');
});

/** The key of the reuse keys a script's calls claimed
 *  (`ScriptScope.shared`). */
const AgentKeys = Context.Service<Deferred.Deferred<Set<string>>>(
  '@texra-ai/worldline/agent/AgentKeys',
);

/**
 * A completed call in the reuse scope whose key is `key`, or a rejection when
 * one of this same script holds it: two calls of one script that would
 * answer the same must say how they differ (`id`). Read from the runs'
 * `tool.result` rows; only an executed result carries a key. A program's
 * result is also a rejection when the revision its child ran is not the
 * one a new child would run (`revision`, read only once a result is found):
 * returning it would answer with other code, and running the program again
 * unasked could repeat its writes.
 */
export const reusable = Effect.fn('agent.reusable')(function* <E, R>(
  call: RunToolCall,
  script: ScriptScope,
  key: string,
  revision: Effect.Effect<string | undefined, E, R>,
) {
  const claimed = yield* script.shared(
    AgentKeys,
    Effect.sync(() => new Set<string>()),
  );
  // Claimed before the read yields, so two calls at once cannot both pass.
  if (claimed.has(key))
    return errorResult(
      'Another subagent call of this script has the same prompt, options and files. Give each a distinct `id` to run both.',
      { name: 'DuplicateCall' },
    );
  claimed.add(key);
  // A script shares calls with its current launcher and siblings. A saved
  // launch id can name a different parent after deletion.
  const access = yield* SessionViewAccess;
  const view = yield* access.latest;
  const { runId } = call.run;
  const self = runViewOf(view, runId);
  const root =
    self?.identity.kind === 'script' ? (self.parentId ?? runId) : runId;
  const origin = yield* (yield* SessionLog).reusable(key, root, (id) => {
    const run = runViewOf(view, id);
    if (id === root) return run?.createdAt;
    return run?.identity.kind === 'script' && run.parentId === root
      ? run.createdAt
      : undefined;
  });
  if (origin?.result.status !== 'executed') return null;
  const { result } = origin;
  const from = result.reusedFrom ?? origin.callId;
  if (result.revision !== (yield* revision))
    return errorResult(
      `Call ${from} ran this program with other code than it has now, so its result is stale. Give this call a new \`id\` to run the program again.`,
      { name: 'StaleResult' },
    );
  const { value } = result;
  const reused = {
    ...result,
    output: `Reused the result of call ${from}: nothing ran again.\n\n${result.output ?? ''}`,
    reusedFrom: from,
    // What this run has spent is read now, not where the result was made.
    ...(typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) && {
        value: {
          ...value,
          spent: requireRun(yield* access.latest, runId).treeUsage.cost,
        },
      }),
  } satisfies ToolResult;
  // cast: a reused result is a child call's own, its value written to
  // `ChildReturnsSchema` when it was made.
  return reused as ChildAnswer;
});
