/**
 * What a {@link LocalSession} reads over its owner's handle, in the public
 * vocabulary: its view (levels, a view reader's inputs, a cold read, the
 * display rows), one run's committed records, the runs this process holds,
 * the user's run listing and its deletion, and the notices it presents. No
 * row type the run history keeps private and no store facet leaves here.
 */
import { Context, Effect, Result, Stream } from 'effect';

import { Interactions } from '@agent/runtime/HostInteractions';
import { RunRegistry } from '@agent/runtime/runRegistry';
import type { RouteUnavailable } from '@common/errors/agentErrors';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { continuationOf } from '@agent/storage/continuation';
import { listRuns } from '@agent/storage/runListing';
import { getRunRecords, readAgentConfig } from '@agent/storage/runOwnership';
import {
  listRunWorkspaceFiles,
  readRecordedWorkspaceFiles,
} from '@agent/storage/runWorkspaceFiles';
import type { RunId } from '@shared/schemas';
import type { RunDeletion } from '@shared/session/storeReads';
import {
  RUN_SETUP_FIELDS,
  runFields,
  runViewOf,
} from '@shared/session/sessionView';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import {
  readCompletedRunConversation,
  readLatestReply,
} from '@agent/storage/completedRunArchive';
import { assembleTrace } from '@agent/storage/traceAssembler';
import { previewConversation } from '@shared/transcript/conversationFormat';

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
  return {
    storeMovedAside: log.movedAside,
    view: {
      current: view.current,
      changes: view.changes,
      subscribe: view.subscribe,
      // Only local writers wait for every commit. An external reader needs
      // a cursor with its data, including the first selection and replay.
      watch: (subscription) =>
        view
          .watch(subscription)
          .pipe(Stream.filter((batch) => batch[0]?._tag !== 'drained')),
      listingHead: view.listingHead,
      read: view.read,
      head: log.now,
      events: log.tail,
    },
    records: (runId) => {
      const stored = getRunRecords(runId);
      const readConversation = read(readCompletedRunConversation(runId));
      return {
        readSetup: read(
          Effect.gen(function* () {
            yield* view.latest;
            const run = view.run(runId);
            const facts = view.record(runId);
            if (!run || !facts?.start) return null;
            const launch = continuationOf(facts);
            const config = yield* readAgentConfig(facts);
            if (launch.config && !config) return null;
            return {
              ...runFields(run, RUN_SETUP_FIELDS),
              config,
              continues: launch.failed === undefined,
            };
          }),
        ),
        readReport: read(stored.readReport()),
        readRunEnd: read(stored.readRunEnd()),
        readWorkspaceFiles: readRecordedWorkspaceFiles(runId).pipe(
          Effect.flatMap(([root, paths]) => listRunWorkspaceFiles(root, paths)),
          read,
        ),
        readSkills: read(stored.readSkills()),
        readConversation,
        readConversationPreview: Effect.map(
          readConversation,
          previewConversation,
        ),
        readLatestReply: read(readLatestReply(runId)),
        readTrace: read(assembleTrace(runId)),
      };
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
