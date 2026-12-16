/**
 * What a {@link LocalSession} reads over its owner's handle, in the public
 * vocabulary: its view (levels, a view reader's inputs, a cold read, the
 * display rows), one run's committed records, the runs this process holds,
 * the user's run listing and its deletion, and the notices it presents. No
 * row type the run history keeps private and no store facet leaves here.
 */
import { Context, Effect, Result, Schema } from 'effect';

import { Interactions } from '@agent/runtime/HostInteractions';
import { RunRegistry } from '@agent/runtime/runRegistry';
import type { RouteUnavailable } from '@common/errors/agentErrors';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { continuationOf } from '@agent/storage/continuation';
import { listRuns } from '@agent/storage/runListing';
import {
  readRunReport,
  readRunEnd,
  readAgentConfig,
} from '@agent/storage/runOwnership';
import {
  listRunWorkspaceFiles,
  readRecordedWorkspaceFiles,
} from '@agent/storage/runWorkspaceFiles';
import type { RunId } from '@shared/schemas';
import { Unavailable } from '@shared/session/runtimeRequest';
import {
  MessagePageQuerySchema,
  type RunDeletion,
  type RunReference,
} from '@shared/session/storeReads';
import {
  RUN_SETUP_FIELDS,
  runFields,
  runViewOf,
} from '@shared/session/sessionView';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { assembleTrace } from '@agent/storage/traceAssembler';

import type { LocalSession } from './sessions.js';

/** What this process holds of one run ({@link LocalSession.held}): a launch
 *  of it in flight here; a run with none has no record. */
export interface HeldRun {
  readonly runId: RunId;
  /** Resolves once every owner of it here has left. */
  readonly drained: Effect.Effect<void>;
  /** Why its running loop would refuse to switch to `model`; undefined
   *  when it would not, or when no loop of it runs here. */
  readonly modelSwitchDisabledReason: (
    model: string,
  ) => Effect.Effect<string | undefined, RouteUnavailable>;
}

/** One deletion removes a whole tree. Try its children separately only
 *  when the tree must stay, as when a single child is still running. */
const deleteRuns =
  (session: Context.Context<SessionServices>): LocalSession['deleteRuns'] =>
  (target) =>
    Effect.gen(function* () {
      const listed = yield* (yield* SessionViewAccess).latest;
      const named = target === 'all' ? [...listed.order] : [target];
      const runs = yield* RunRegistry;
      const deleted: RunId[] = [];
      const active: RunId[] = [];
      const failed: RunDeletion['failed'][number][] = [];
      for (const id of named) {
        const run = runViewOf(listed, id);
        if (!run) continue;
        const result = yield* Effect.result(runs.remove(run));
        if (Result.isSuccess(result)) {
          if (target === 'all')
            for (const removed of result.success) deleted.push(removed);
          else deleted.push(id);
          continue;
        }
        const error = result.failure;
        if (error._tag === 'RunActive' || error._tag === 'Rejected')
          active.push(id);
        else failed.push({ runId: id, error });
        if (target === 'all')
          for (const child of run.childIds) named.push(child);
      }
      return { deleted, active, failed };
    }).pipe(Effect.provide(session));

/** The members of the {@link LocalSession} over `session` (its owners'
 *  services) that read it. */
export function sessionReads(
  session: Context.Context<SessionServices>,
): Pick<
  LocalSession,
  | 'storeMovedAside'
  | 'view'
  | 'records'
  | 'listRuns'
  | 'held'
  | 'heldIds'
  | 'deleteRuns'
  | 'emit'
  | 'drained'
> {
  const view = Context.get(session, SessionViewAccess);
  const log = Context.get(session, SessionLog);
  const runs = Context.get(session, RunRegistry);
  const interactions = Context.get(session, Interactions);
  /** Reads over this session's services. */
  const read = <A, E>(effect: Effect.Effect<A, E, SessionServices>) =>
    Effect.provide(effect, session);
  // The reader can be a window behind on notifications. Check its
  // selection here, where the database and listing share an owner. If
  // a write crossed the read, check again before returning the answer.
  const record = <A, E>(
    run: RunReference,
    query: (
      id: RunId,
      facts: ReturnType<typeof log.facts>,
    ) => Effect.Effect<A, E, SessionServices>,
  ) => {
    if (typeof run === 'string') return read(query(run, log.facts(run)));
    const { runId, historyId, createdAt } = run;
    // Keep the facts that identified the selection. A damaged start can
    // still identify a listed run, but cannot supply its records.
    const current = Effect.filterOrFail(
      log.facts(runId),
      (facts) =>
        historyId === view.historyId &&
        (facts?.start?.commit ?? view.run(runId)?.createdAt) === createdAt,
      () =>
        new Unavailable({
          runId,
          reason: 'The selected task changed during the request.',
        }),
    );
    return Effect.gen(function* () {
      const through = log.now();
      const facts = yield* current;
      const result = yield* read(query(runId, Effect.succeed(facts)));
      if (through !== log.now()) yield* current;
      return result;
    });
  };
  return {
    storeMovedAside: log.movedAside,
    view: {
      historyId: view.historyId,
      current: view.current,
      changes: view.changes,
      listings: view.listings,
      listingsFor: view.listingsFor,
      activity: view.activity,
      requests: view.requests,
      attention: view.attention,
      turnEnds: view.turnEnds,
      subscribe: view.subscribe,
      watch: view.watch,
      read: view.read,
      head: log.now,
      applied: view.applied,
      eventBatches: log.eventBatches,
    },
    records: {
      readSetup: (run) =>
        record(run, (runId, source) =>
          Effect.gen(function* () {
            const facts = yield* source;
            const listed = view.run(runId);
            if (!listed || !facts?.start) return null;
            const launch = continuationOf(facts);
            const config = yield* readAgentConfig(facts);
            if (launch.config && !config) return null;
            return {
              ...runFields(listed, RUN_SETUP_FIELDS),
              config,
              continues: launch.failed === undefined,
            };
          }),
        ),
      readReport: (run) =>
        record(run, (_, facts) => Effect.flatMap(facts, readRunReport)),
      readRunEnd: (run) =>
        record(run, (_, facts) => Effect.flatMap(facts, readRunEnd)),
      readWorkspaceFiles: (run) =>
        record(run, (id, source) =>
          Effect.gen(function* () {
            const [root, paths] = yield* readRecordedWorkspaceFiles(
              id,
              yield* source,
            );
            return yield* listRunWorkspaceFiles(root, paths);
          }),
        ),
      readSkills: (run) =>
        record(run, (id) =>
          Effect.map(log.last(id, 'tools.offered'), (row) =>
            row?.type === 'tools.offered' ? row.payload.skills : [],
          ),
        ),
      readConversation: (run) =>
        record(run, (id) =>
          Effect.map(log.conversation(id, 'all'), (page) => page.messages),
        ),
      readConversationPreview: (run) => record(run, log.conversationPreview),
      readLatestReply: (run) =>
        record(run, (id, source) =>
          Effect.flatMap(source, (facts) =>
            facts ? log.latestReply(id) : Effect.succeed(null),
          ),
        ),
      readTrace: (run) =>
        record(run, (_, facts) => Effect.flatMap(facts, assembleTrace)),
      readMessages: (run, query) =>
        record(run, (id) =>
          Effect.flatMap(
            Schema.decodeUnknownEffect(MessagePageQuerySchema)(query),
            (page) => log.readMessages(id, page),
          ),
        ),
    },
    listRuns: (query) => read(listRuns(query)),
    heldIds: runs.heldIds,
    held: (runId) => {
      const run = runs.get(runId);
      if (!run) return undefined;
      return {
        runId,
        drained: Effect.asVoid(run.drained),
        modelSwitchDisabledReason: (model) =>
          run.controls?.modelSwitchDisabledReason(model) ?? Effect.undefined,
      };
    },
    deleteRuns: deleteRuns(session),
    emit: interactions.emit,
    drained: log.drained,
  };
}
