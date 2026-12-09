/**
 * The child run an awaited `agent`, `program` or `self()` call answers
 * from, and what its card and its result read of it.
 *
 * A call's child is named by the call and its intent attempt
 * (`agentChildRunId`), so a resumed call finds what an earlier attempt
 * launched. The child's own aggregate says what became of it: `run.start` is
 * the launch, and its `run.end` is its durable answer. A child a process
 * that exited left without an end is resumed under its own id, not launched again;
 * any other ended child's end is the call's answer, which the model reads
 * and decides on.
 *
 * A script's awaited call may also be answered by a completed call before
 * it with the same prompt, options and file bytes (`reusable`).
 *
 * The call that waits for a child holds the wait to the time limit the call
 * named (`withinTime`), on a launch and a resume alike. A spend cap is not
 * the call's: it is recorded on the child run at its start and held by the
 * session (`spendCap.ts`).
 */

// Node imports
import { createHash } from 'node:crypto';

// Third-party imports
import {
  Context,
  type Deferred,
  Effect,
  FileSystem,
  Iterable,
  Option,
  Schema,
  Stream,
} from 'effect';
import type { AgentRunServices } from '@agent/runtime/runRegistry';

// Local imports
import { getRunRecords, callChildRunId } from '@agent/storage/runOwnership';
import type { RunToolCall, ScriptScope } from '@agent/runtime/RunCall';
import {
  RUN_OUTCOME,
  RunEndSchema,
  type RunEnd,
  type RunId,
  type SubagentProgressNotify,
  type SubagentProgressUpdate,
  ToolError,
  type ToolResult,
  type ToolResultPayload,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { type SessionView } from '@shared/session/sessionView';
import { errorResult, type ToolAnswer } from '@tools/core/result';
import { normalizeStructuredOutputSchema } from '@tools/structuredOutput';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { formatResultCount } from '@utils/text/stringUtils';

// Local file imports
import {
  resumeSubagentInBand,
  type ChildRunEnd,
  type ChildWaitError,
} from './childLaunch';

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

/** One compact line per child progress update, for an awaited child: the
 *  call streams it to its card. */
function describeSubagentProgress(
  agentName: string,
  update: SubagentProgressUpdate,
): string {
  switch (update.kind) {
    case 'started':
      return `Subagent '${agentName}' started`;
    case 'plan':
      return `Subagent '${agentName}' plan: ${update.objective}`;
    case 'overview':
      return `Subagent '${agentName}': ${formatResultCount(update.toolCallCount, 'tool call')}, ${formatResultCount(update.filesChanged, 'file')} changed`;
  }
}

/** Prints an awaited child's progress on its call's card: transient text,
 *  never a row of the run. The child's own run is where its progress is kept. */
export const printSubagentProgress =
  (agentName: string, emit: (text: string) => void) =>
  (update: SubagentProgressUpdate): void =>
    emit(`${describeSubagentProgress(agentName, update)}\n`);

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

/** Most children one script may launch, by `agent()` and `self()` together. */
const AGENT_CALL_LIMIT = 1000;

/** The key of the children a script has launched (`ScriptScope.shared`). */
const AgentLaunches = Context.Service<Deferred.Deferred<{ count: number }>>(
  '@texra-ai/worldline/agent/AgentLaunches',
);

/**
 * Counts the child `script` is about to launch, or returns the error result
 * once it has launched `AGENT_CALL_LIMIT`. Called just before a launch: a
 * reused, recovered or rejected call launches none, and a resume's replayed
 * calls never reach it.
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

/** The child run one attempt of a call runs under, `call`'s own by
 *  default ({@link callChildRunId}). */
export const agentChildRunId = (
  call: RunToolCall,
  attempt = call.attempt,
): RunId =>
  callChildRunId({
    parentId: call.run.runId,
    responseId: call.responseId,
    callId: call.callId,
    attempt,
  });

/** The child the latest earlier attempt of this call launched, if any. */
export const earlierChild = Effect.fn('agent.earlierChild')(function* (
  call: RunToolCall,
): Effect.fn.Return<RunId | null, DatabaseReadFailed, SessionLog> {
  const priorChildren = Iterable.take(
    Iterable.makeBy((index) => agentChildRunId(call, call.attempt - index - 1)),
    call.attempt - 1,
  );
  const found = yield* Effect.findFirst(priorChildren, (runId) =>
    getRunRecords(runId).exists(),
  );
  return Option.getOrNull(found);
});

/** What an existing child's rows say this call does with it. */
type ChildStanding =
  /** It ended after its work began: its end is the call's answer. */
  | { readonly kind: 'answered'; readonly result: RunEnd }
  /** Left with no end by a process that exited: it continues under its
   *  own id. */
  | { readonly kind: 'resume' }
  /** It ended before any turn: nothing it did can be repeated. */
  | { readonly kind: 'fresh' };

const standingOf = Effect.fn('agent.childStanding')(function* (
  runId: RunId,
): Effect.fn.Return<ChildStanding, DatabaseReadFailed, AgentRunServices> {
  const facts = yield* (yield* SessionLog).facts(runId);
  const end = yield* getRunRecords(runId).readRunEnd();
  // No end: its process exited, and it continues where it stopped. A
  // stop ends the call.
  if (end === null) return { kind: 'resume' };
  // Failed before its first turn began: nothing it did can be repeated.
  if (
    end.outcome === RUN_OUTCOME.FAILED &&
    (facts?.position === null || facts?.position.payload.at === 'turn.ready')
  )
    return { kind: 'fresh' };
  // Anything else ended: its end answers the call as it stands, a failure
  // included, and the model reads that answer and decides what follows.
  return { kind: 'answered', result: end };
});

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

/**
 * Finish a call from the child an earlier attempt of it left, before
 * anything about a launch is decided again: the child was approved and
 * configured when it launched. An ended child is read back, and one cut
 * short is resumed under its id. Null when no child answers the call: this
 * attempt launches its own.
 */
export const recoverAgentChild = Effect.fn('agent.recoverChild')(function* (
  call: RunToolCall,
  recovery: {
    /** Progress lines for the parent's trace. */
    readonly notify: SubagentProgressNotify;
    /** How long the wait for a child resumed now lasts; an answered
     *  child's read is not timed. */
    readonly timeoutMs: number | null | undefined;
  },
): Effect.fn.Return<
  ChildRunEnd | null,
  ChildWaitError | AgentTimedOut,
  AgentRunServices
> {
  const earlier = yield* earlierChild(call);
  if (earlier === null) return null;
  const standing = yield* standingOf(earlier);
  switch (standing.kind) {
    case 'answered':
      return { runId: earlier, result: standing.result };
    case 'fresh':
      return null;
    case 'resume': {
      const { result } = yield* withinTime(
        recovery.timeoutMs,
        resumeSubagentInBand(call, earlier, recovery.notify),
      );
      return { runId: earlier, result };
    }
  }
});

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

/**
 * The runs whose completed calls a call may reuse: the run that issued
 * the `script` call, and the background script runs it launched. A call of
 * a background script's run reaches its parent and its siblings this way.
 * Both follow each script's launch parent.
 */
const reuseScope = Effect.fn('agent.reuseScope')(function* (call: RunToolCall) {
  const { runId } = call.run;
  const view = yield* (yield* SessionViewAccess).read([]);
  const self = view.runs.get(runId);
  const root =
    self?.identity.kind === 'script' ? (self.launch?.id ?? runId) : runId;
  const scripts = [...view.runs.values()].filter(
    (run) => run.identity.kind === 'script' && run.launch?.id === root,
  );
  return [root, ...scripts.map((run) => run.id)];
});

/** What `runId` and every run under it have spent. The view lists every
 *  run with a row, so a run missing from it is a broken invariant, never a
 *  spend of $0 that would let a script's cost cap pass. */
export function treeCostOf(view: SessionView, runId: RunId): number {
  const run = view.runs.get(runId);
  if (run === undefined)
    throw new Error(`Run ${runId} is missing from its session's view.`);
  return run.treeUsage.cost;
}

/** What the calling run and every run under it have spent so far. */
const spentBy = (call: RunToolCall) =>
  Effect.map(
    SessionViewAccess.use((access) => access.read([])),
    (view) => treeCostOf(view, call.run.runId),
  );

/** The key of the reuse keys a script's calls claimed, each with the call
 *  that claimed it (`ScriptScope.shared`). */
const AgentKeys = Context.Service<Deferred.Deferred<Map<string, string>>>(
  '@texra-ai/worldline/agent/AgentKeys',
);

/**
 * A completed call in the reuse scope whose key is `key`, or a rejection when
 * one of this same script holds it: two calls of one script that would
 * answer the same must say how they differ (`id`). Read from the runs'
 * `tool.result` rows; only an executed result carries a key.
 */
export const reusable = Effect.fn('agent.reusable')(function* (
  call: RunToolCall,
  script: ScriptScope,
  key: string,
) {
  const siblings = yield* script.shared(
    AgentKeys,
    Effect.sync(() => new Map<string, string>()),
  );
  const { callId } = call;
  const duplicate = errorResult(
    'Another agent call of this script has the same prompt, options and files. Give each a distinct `id` to run both.',
    { name: 'DuplicateCall' },
  );
  // Claimed before the read yields, so two calls at once cannot both pass.
  const claimed = siblings.get(key);
  if (claimed !== undefined && claimed !== callId) return duplicate;
  siblings.set(key, callId);
  const log = yield* SessionLog;
  const results = yield* Effect.forEach(yield* reuseScope(call), (runId) =>
    log.runRows(runId, 'results'),
  );
  // The calling response, its calls each with the `script.call` row of the
  // script that issued it.
  const { pendingResponse } = yield* call.state;
  let origin: ToolResultPayload | undefined;
  for (const row of Iterable.flatMap(results, (run) => run.results)) {
    if (row.result.status !== 'executed' || row.result.reuseKey !== key)
      continue;
    // A sibling a resume handed back from its row never ran here to claim.
    if (
      row.responseId === pendingResponse?.responseId &&
      row.callId !== callId &&
      pendingResponse.records[row.callId]?.script?.scriptCallId ===
        script.callId
    )
      return duplicate;
    origin = row;
  }
  if (origin?.result.status !== 'executed') return null;
  const { result } = origin;
  const from = result.reusedFrom ?? origin.callId;
  const { value } = result;
  const reused = {
    ...result,
    output: `Reused the result of call ${from}: nothing ran again.\n\n${result.output ?? ''}`,
    reusedFrom: from,
    // What this run has spent is read now, not where the result was made.
    ...(typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) && {
        value: { ...value, spent: yield* spentBy(call) },
      }),
  } satisfies ToolResult;
  // cast: a reused result is a child call's own, its value written to
  // `ChildReturnsSchema` when it was made.
  return reused as ChildAnswer;
});
