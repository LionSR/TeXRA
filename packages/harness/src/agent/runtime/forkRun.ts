/**
 * Fork: a new root run whose history is another run's model view at a
 * finished position. The new run's `run.start` names where its history came
 * from (`provenance: { from, at }`), and its first run history
 * row is the `context.edit` that seeds that view, followed by the loop state
 * a resume restores and a `waiting` position: the fork is a conversation
 * waiting for its user's next message, which any host's Resume or follow-up
 * continues. The source's offered system text and tools are not copied: a
 * run's offered set is
 * recorded only where a step opens, so the fork's first step records its
 * own. Nothing pending is copied (no follow-up, request or retry permit),
 * its usage starts at zero, and of the source's own plugin facts it starts
 * with the row it held at the cut of each kind the process's plugins read.
 * `forkSeed` is the same cut as a child its caller launches at once: a
 * script's `self()`.
 */
import { Effect, Option, Result } from 'effect';

import { readAgentConfig, readRunBinding } from '@agent/storage/runOwnership';
import {
  type RegistrationError,
  registrationRows,
} from '@agent/storage/runLifecycle';
import type { SessionRoots } from '@platform/rootedFs';
import {
  type AgentConfig,
  type RunId,
  type FactName,
  type ToolFact,
  generateRunId,
  factName,
  runNoun,
  runsScript,
} from '@shared/schemas';
import type { RunRows } from '@shared/session/runRowsShape';
import type { RegisterRunOptions } from '@shared/session/runFacts';
import { type OutcomeOf, Rejected } from '@shared/session/runtimeRequest';
import {
  type Approvals,
  type CellError,
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import type { RunHistoryDraft, RunState } from '@shared/session/runState';
import { descriptionRow } from '@shared/session/runFacts';
import { factRows } from '@tools/plugins';
import { ToolRegistry } from '@tools/toolTable';

import { configRow, positionRow } from './loop/rows';
import { mediaDigests } from './providerMessages';

/** Whether nothing is in flight: no invocation or response (a request
 *  waits only inside a response's call). A turn's beginning is quiet (its
 *  input is in, nothing answered it yet), so a child can be forked there. */
const isQuiet = (state: RunState): boolean =>
  state.accepted === null && state.pendingResponse === null;

/**
 * Whether the run stands at a finished position: at a turn boundary,
 * with no invocation or response (nor its calls). A cut anywhere else
 * would carry a result nobody produced.
 */
const isAtTurnBoundary = (state: RunState): boolean =>
  // Input taken for a turn that has not run (`turn.ready`) is inside it.
  state.at === 'waiting' && isQuiet(state);

const refused = (reason: string) => new Rejected({ reason });

/** What a fork reads and writes of its session. */
type ForkServices =
  | ToolRegistry
  | SessionLog
  | SessionViewAccess
  | RunHistory
  | SessionRoots
  | Approvals;

/** The latest quiet position or the one named by `at`, and the launch
 *  configured for the model at that position. */
const cutOf = Effect.fn('forkRun.cut')(function* (
  from: RunId,
  config: AgentConfig,
  at: number | null,
  /** A child's fork: the latest such point before this sequence number,
   *  a turn's beginning included. */
  before?: number,
) {
  const log = yield* SessionLog;
  const runHistory = yield* RunHistory;
  if (runsScript(config))
    return yield* refused('Only a conversation can be forked.');
  // The issuer's sequence names a model response, never a position.
  const positions = yield* log.rows(from, ['run.position'], before);
  const boundaries = positions.filter(
    (row) =>
      row.payload.at === 'waiting' ||
      (before !== undefined && row.payload.at === 'turn.begin'),
  );
  // By default, take the latest boundary whose state is quiet.
  const candidates =
    at === null
      ? boundaries.toReversed()
      : boundaries.filter((row) => row.seq === at);
  const cut = yield* Effect.findFirstFilter(candidates, ({ seq }) =>
    Effect.map(runHistory.load(from, seq), (state) =>
      state !== null &&
      state.at !== null &&
      (before === undefined ? isAtTurnBoundary(state) : isQuiet(state))
        ? Result.succeed({ seq, state })
        : Result.failVoid,
    ),
  );
  if (Option.isNone(cut)) {
    return yield* refused(
      'A fork starts at a quiet point of a conversation: the end of one of its turns.',
    );
  }
  const found = cut.value;
  // A child's fork is a root: the structured result its parent's call asked
  // for is not its. It runs on the model its source was on at the cut, bound
  // as it was.
  const { outputSchema: _schema, ...launched } = config;
  const record = { ...launched, model: found.state.modelId ?? launched.model };
  return { ...found, record };
});

/**
 * The parts common to every copy of a conversation at this cut. Each fork
 * links the same media and copies the base system text and the plugin facts
 * its tools recognize. Its opening step records its own offered tools.
 */
const forkRows = Effect.fn('forkRun.rows')(function* (
  from: RunId,
  seq: number,
  { input, contents, messages }: RunState,
) {
  const copied = new Set(
    [...(yield* ToolRegistry).entries.values()].flatMap(({ factKinds = [] }) =>
      factKinds.map(factName),
    ),
  );
  const latest = new Map<FactName, ToolFact>();
  if (copied.size > 0) {
    const rows = yield* (yield* SessionLog).rows(from, ['plugin.fact'], seq);
    for (const row of rows) {
      const key = factName(row);
      if (copied.has(key)) {
        const { plugin, kind, version, value } = row;
        latest.set(key, { plugin, kind, version, value });
      }
    }
  }
  const kept = [...latest.values()];
  const system = input.system;
  const named =
    system === undefined ? [] : [{ digest: system, value: contents[system] }];
  // A fork can add text to the source messages. It cannot change their
  // media, so find their addresses just once, even for many children.
  const blobs = mediaDigests(messages).map((digest) => ({ digest }));
  return (runId: RunId, history: RunState['messages']): RunHistoryDraft[] => [
    {
      type: 'context.edit',
      aggregateId: runId,
      payload: { cause: 'fork', messages: history, input },
      ...(blobs.length > 0 && { blobs }),
    },
    ...named.map((payload): RunHistoryDraft => ({
      type: 'context.blob',
      aggregateId: runId,
      payload,
    })),
    ...factRows(kept, runId),
  ];
});

/**
 * Fork run `from` at `at`, the `seq` of a position in its run
 * history, or at the end of its last completed turn when `at` is null (a
 * run in a turn now is forked from before it). Returns its id and the commit
 * that holds the entire fork. The host can then resume it.
 */
export const forkRun = Effect.fn('forkRun')(function* (
  from: { readonly id: RunId; readonly uid: string },
  at: number | null,
): Effect.fn.Return<
  OutcomeOf<'run.fork'>,
  Rejected | RegistrationError | CellError,
  ForkServices
> {
  const facts = yield* (yield* SessionLog).facts(from.id);
  const configAtLaunch = yield* readAgentConfig(facts);
  if (configAtLaunch === null)
    return yield* refused('Only a conversation can be forked.');
  if (!facts?.start) {
    const noun = runNoun((yield* SessionViewAccess).run(from.id));
    return yield* refused(`The ${noun} ${from.id} has no recorded start.`);
  }
  const { start, title } = facts;
  const { seq: cut, state, record } = yield* cutOf(from.id, configAtLaunch, at);
  const runId = generateRunId();
  const { rows, config } = yield* registrationRows(runId, record, {
    identity: start.identity,
    takesFollowUps: true,
    provenance: { from, at: cut },
  });
  // Registration, the source's title (by whoever wrote it) and history are
  // one commit, through the fork's cell: a fork exists with its history or
  // not at all.
  const cell = yield* (yield* RunHistory).open(runId, {
    registration:
      title === null
        ? rows
        : [...rows, descriptionRow(runId, title.description, title.by)],
  });
  const copy = yield* forkRows(from.id, cut, state);
  const { commit } = yield* cell.append([
    ...copy(runId, state.messages),
    // Its one `run.config`: bound as its source was at the cut, or as its
    // registration built it for a source that never bound.
    state.backend === null
      ? config
      : configRow(runId, record, {
          modelId: record.model,
          backend: state.backend,
        }),
    positionRow(runId, state, 'waiting'),
  ]);
  return { kind: 'forked', runId, cursor: commit };
});

/**
 * The conversation shared by the forked `self()` calls of a script. Only
 * the child's id and prompt vary. A background script names its launching
 * card, unique even when the provider reuses a call id. Its run can start
 * after later turns, so cut before the response that issued the card.
 */
export const forkSeed = Effect.fn('forkSeed')(function* (
  from: RunId,
  child: RunRows['start'],
  config: AgentConfig,
) {
  const issued = child && (yield* (yield* SessionLog).launchingCall(child));
  if (child && !issued)
    return yield* refused(
      `The call that launched the script is missing from conversation ${from}.`,
    );
  const { seq, state, record } = yield* cutOf(
    from,
    config,
    null,
    issued?.seq ?? Number.MAX_SAFE_INTEGER,
  );
  const copy = yield* forkRows(from, seq, state);
  // A model switch between the start of the turn and the script's call
  // belongs to the child. A switch after the call does not.
  const bound = yield* readRunBinding(from, issued?.seq);
  const binding = bound.backend === null ? null : { backend: bound.backend };
  const last = state.messages.at(-1);
  const prefix =
    last?.role === 'user' ? state.messages.slice(0, -1) : state.messages;
  const user =
    last?.role === 'user' ? last : { role: 'user' as const, content: [] };
  return {
    record: { ...record, model: bound.modelId ?? record.model },
    seed(
      runId: RunId,
      prompt: string,
    ): NonNullable<RegisterRunOptions['seed']> {
      // The prompt completes a user message already at the cut, or starts one.
      const messages: RunState['messages'] = [
        ...prefix,
        { ...user, content: [...user.content, { kind: 'text', text: prompt }] },
      ];
      return { rows: copy(runId, messages), binding };
    },
  };
});
