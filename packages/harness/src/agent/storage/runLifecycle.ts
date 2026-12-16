/** A run's registration, a resume's activation, a stop and a run's end:
 *  the lifecycle rows, each built by the transaction that commits it
 *  (record reads: `SessionLog.facts`). */

import { Context, Effect, Result, Schema } from 'effect';

import { wakeNotes } from '@agent/followUp/followUpMessages';
import { cancelWakeRows, Inbox } from '@agent/followUp/Inbox';
import { formatDelivery } from '@agent/runtime/deliveryEnvelope';
import { LaunchRefused } from '@common/errors/agentErrors';
import { logFailure, withLogChannel } from '@logger/effectLog';
import { NO_APPROVAL_GRANTS } from '@shared/approvalBypassKind';
import {
  emptyRunEndOutput,
  runEndErrorMessage,
  RUN_OUTCOME,
  RunRecordFieldsSchema,
  type ChildRunDelivery,
  type CommitOrdinal,
  type ProcessExit,
  type SessionRowDraft,
  type RunEnd,
  type RunEndOutput,
  type RunId,
  type RunOutcome,
  type RunStopReason,
  type RunRecord,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import {
  type CellError,
  RunHistory,
  SessionLog,
} from '@shared/session/runHistory';
import {
  configRow,
  descriptionRow,
  type RegisterRunOptions,
} from '@shared/session/runFacts';
import { reportRecipients } from '@shared/session/runRowReads';
import type { RunRows } from '@shared/session/runRowsShape';
import type { RunInputDraft } from '@shared/session/runState';
import type { Append, NonStateDraft } from '@shared/session/sessionEvents';
import type { LogWriteError } from '@shared/session/sessionLog';

/** The registration batch and the start the opening reads from it. */
export interface Registration {
  readonly rows: readonly SessionRowDraft[];
  readonly start: Extract<SessionRowDraft, { type: 'run.start' }>;
}

/** A launch reads its parent and refuses a stopped parent or an existing id. */
export type RegistrationError = DatabaseReadFailed | LaunchRefused;

/** Register a process or an external agent with its configuration.
 *  Native runs register when they commit their first step. */
export const registerRun = Effect.fn('registerRun')(function* (
  runId: RunId,
  record: RunRecord,
  options: RegisterRunOptions,
): Effect.fn.Return<
  CommitOrdinal,
  RegistrationError | CellError | Schema.SchemaError,
  SessionLog | RunHistory
> {
  const { rows } = yield* registrationRows(runId, options);
  // A process record can come from a plugin. Native launches already
  // checked their configuration and write it once the model binds.
  const config = yield* Schema.decodeUnknownEffect(RunRecordFieldsSchema)(
    record,
  );
  const cell = yield* (yield* RunHistory).open(runId, {
    registration: [...rows, configRow(runId, config)],
  });
  return (yield* cell.append([])).activatedAt;
});

/** Prepare a start, activation and optional title. The caller commits
 *  them with the initial configuration and history in one transaction. */
export const registrationRows = Effect.fn('registrationRows')(function* (
  runId: RunId,
  options: RegisterRunOptions,
): Effect.fn.Return<Registration, RegistrationError, SessionLog> {
  const log = yield* SessionLog;
  if (yield* log.facts(runId))
    return yield* new LaunchRefused({
      message: `Run ${runId} already exists; resume it.`,
    });
  const parentId = options.parent?.id;
  if (parentId !== undefined) {
    const parent = yield* log.facts(parentId);
    if (parent === null)
      return yield* new LaunchRefused({
        message: `Parent run ${parentId} is unavailable.`,
      });
    if (parent.stop !== null || parent.end !== null)
      return yield* new LaunchRefused({
        message: `Cannot launch child run ${runId} under run ${parentId}: that run was stopped.`,
      });
  }
  const start = {
    type: 'run.start',
    aggregateId: runId,
    identity: options.identity,
    takesFollowUps: options.takesFollowUps,
    parent: options.parent ?? null,
    provenance: options.provenance ?? null,
    grants: options.grants ?? NO_APPROVAL_GRANTS,
    maxCostUsd: options.maxCostUsd ?? null,
  } satisfies Registration['start'];
  const rows: SessionRowDraft[] = [
    start,
    { type: 'run.activate', aggregateId: runId },
  ];
  if (options.description !== undefined)
    rows.push(descriptionRow(runId, options.description, 'model'));
  return { rows, start };
});

/** What ends a run: its outcome and the facts its `run.end` carries. */
export interface RunEnding {
  readonly outcome: RunOutcome;
  /** The classified error behind a FAILED outcome, when the run has one. */
  readonly error?: RunEnd['error'];
  /** What the run produced; absent (empty) for a stop's end or a child. */
  readonly output?: RunEndOutput;
  /** How a process run's command exited; absent for any other run, and
   *  for a stopped one (the interruption is the fact). */
  readonly exit?: ProcessExit;
  /** The run's report: its delivery, kept rendered as the run's
   *  `run.report` (the envelope a recipient's model reads) and queued typed
   *  on the input of each run it worked for, unless that run's call awaits
   *  it (it reads the report itself). Null, or absent: nothing to report
   *  (a stop). */
  readonly report?: ChildRunDelivery | null;
}

/** The committed outcome and the runs whose input the report reached. */
type EndedRun = {
  readonly outcome: RunOutcome;
  readonly delivered: readonly RunId[];
} | null;

/** What a run's end reads of its session. */
type EndServices = SessionLog | Inbox;

/** What a run's end fails with: its rows' read or commit. */
export type EndError = CellError | LogWriteError;

/** The log channel of a run's end: its verdict, its report and its rows. */
export const RUN_LIFECYCLE_CHANNEL = 'agentRunLifecycle';

/** The two services the end's transaction reads from the caller. */
const endServices = Effect.map(
  Effect.context<EndServices>(),
  Context.pick(SessionLog, Inbox),
);

/**
 * The id a run's report is queued under on each recipient's input, one per
 * lifecycle (`${runId}:${activation}`): a replay of the delivery writes
 * nothing, and a second delivery of one lifecycle is a duplicate. A
 * lifecycle delivers once, by its end's report or, for one a dead process
 * cut short, by the notice that it was interrupted.
 */
export const deliveryId = (runId: RunId, facts: RunRows): string =>
  `${runId}:${facts.activation?.commit ?? 0}`;

/**
 * A run's report queued on the input of each run it works for, decided in
 * the job committing its end, under the lifecycle's {@link deliveryId}:
 * the runs {@link reportRecipients} names. A closed, deleted or unreadable recipient
 * refuses it, with a warning once the job commits; the run's own rows
 * still commit.
 */
const replyDelivery = Effect.fn('replyDelivery')(function* (
  runId: RunId,
  facts: RunRows,
  delivery: ChildRunDelivery,
): Effect.fn.Return<readonly RunInputDraft[], never, Inbox | SessionLog> {
  const inbox = yield* Inbox;
  const undelivered = (why: string, error?: Error) =>
    Effect.as(
      logFailure(
        RUN_LIFECYCLE_CHANNEL,
        `Run ${runId}: its report was not delivered; ${why}. The report stays on the run.`,
      )(error),
      [],
    );
  const input = yield* Effect.result((yield* SessionLog).asking(runId));
  if (Result.isFailure(input))
    return yield* undelivered('its own input cannot be read', input.failure);
  const recipients = reportRecipients(
    input.success,
    facts.start?.parent ?? null,
  );
  const item = {
    delivery,
    from: { kind: 'run', runId } as const,
    deliveryId: deliveryId(runId, facts),
  };
  const rows = yield* Effect.forEach(recipients, ({ id, current }) => {
    if (!current) return undelivered(`run ${id} was removed`);
    return inbox.acceptance(id, item, {}).pipe(
      Effect.matchEffect({
        onSuccess: ({ sent, rows }) =>
          sent.kind === 'refused'
            ? undelivered(`the input of run ${id} is closed`)
            : Effect.succeed(rows),
        onFailure: (error) =>
          undelivered(`run ${id} is closed or cannot be read`, error),
      }),
    );
  });
  return rows.flat();
});

/**
 * A run's end in a transaction's job (its `append`), decided from what it reads under the lock
 * (its queued messages stay for its resume): its `run.end`, its report
 * with the delivery to the run it works for ({@link replyDelivery}), and
 * a stop's rows ahead of them when the stop ends the run.
 * A run never created has nothing to end; one that ended in its current
 * lifecycle keeps that end.
 */
const endIn = Effect.fn('endIn')(function* (
  append: Append,
  runId: RunId,
  facts: RunRows,
  input: RunEnding,
  ahead: readonly NonStateDraft[] = [],
): Effect.fn.Return<EndedRun, EndError, EndServices> {
  const { outcome, error, exit } = input;
  if (facts.end !== null) {
    if (error !== undefined)
      yield* Effect.logWarning(
        `Run ${runId} had ended: ${runEndErrorMessage(error)}`,
      );
    return { outcome: facts.end.outcome, delivered: [] };
  }
  // Why a cancelled run stopped is its `run.stop` row, not its end's.
  const end = {
    outcome,
    ...(error && { error }),
    ...(exit && { exit }),
    output: input.output ?? emptyRunEndOutput(),
  };
  const report =
    input.report == null
      ? []
      : [
          {
            type: 'run.report' as const,
            aggregateId: runId,
            report: formatDelivery(input.report),
          },
          ...(yield* replyDelivery(runId, facts, input.report)),
        ];
  const committed = yield* append([
    ...ahead,
    { type: 'run.end', aggregateId: runId, ...end },
    ...report,
  ]);
  return {
    outcome,
    delivered: committed.flatMap((row) =>
      row.type === 'followup.queued' ? [row.aggregateId] : [],
    ),
  };
}, withLogChannel(RUN_LIFECYCLE_CHANNEL));

/**
 * The one transaction of a run's end ({@link endIn}), run by the fiber
 * that drove the run as it exits or by a parent on resume. The parent
 * decides from the current rows and can leave a new activation alone.
 * A failed transaction fails the caller: the run then reads as interrupted
 * at its next open, which is the truth, since the process could not write
 * its end.
 */
export const endRunRows = Effect.fn('endRunRows')(function* (
  runId: RunId,
  decide: (facts: RunRows) => RunEnding | null,
): Effect.fn.Return<EndedRun, EndError, EndServices> {
  const log = yield* SessionLog;
  const services = yield* endServices;
  return yield* log.transact((append) =>
    Effect.gen(function* () {
      const facts = yield* log.facts(runId);
      if (facts === null) return null;
      const ending = decide(facts);
      return ending === null
        ? null
        : yield* endIn(append, runId, facts, ending);
    }).pipe(Effect.provide(services)),
  );
});

/**
 * The rows a stop commits for `runId`: its `run.stop` row, and, for a run
 * no fiber here drives (`end`), its CANCELLED end in the same batch, and
 * the drop of the wake notes it has pending. A run whose lifecycle ended
 * gets no stop row: only its pending wake notes are left to stop. The first stop
 * of a lifecycle stands, and a second ask adds no row. Answers whether
 * the addressed run exists. A caller stopping an idle task checks its
 * creation in the same transaction that would write the stop.
 */
export const stopRun = Effect.fn('stopRun')(function* (
  runId: RunId,
  reason: RunStopReason,
  end: boolean,
  expectedStart?: CommitOrdinal,
): Effect.fn.Return<boolean, EndError, EndServices> {
  const log = yield* SessionLog;
  const services = yield* endServices;
  return yield* log.transact((append) =>
    Effect.gen(function* () {
      const facts = yield* log.facts(runId);
      if (
        !facts ||
        (expectedStart !== undefined && facts.start?.commit !== expectedStart)
      )
        return false;
      // A stop also ends what the run arranged for itself: the wake notes
      // it has pending are dropped, so a stopped run does not continue on
      // its own later. One that had ended already has only those to stop.
      const wakes = cancelWakeRows(
        runId,
        wakeNotes((yield* (yield* Inbox).read(runId)).followUps),
      );
      if (facts.end !== null) {
        if (wakes.length > 0) yield* append(wakes);
        return true;
      }
      const stop =
        facts.stop === null
          ? [
              {
                type: 'run.stop',
                aggregateId: runId,
                reason,
              } as const,
              ...wakes,
            ]
          : wakes;
      if (!end) {
        if (stop.length > 0) yield* append(stop);
        return true;
      }
      yield* endIn(
        append,
        runId,
        facts,
        { outcome: RUN_OUTCOME.CANCELLED },
        stop,
      );
      return true;
    }).pipe(Effect.provide(services)),
  );
});
