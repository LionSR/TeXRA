/**
 * The registry of the session store's row kinds. Each kind the store holds
 * carries the version this build writes and reads, and where the listing
 * keeps its newest row. The session store's row codec is the one reader of
 * the version; `listingTypeOf` reads the listing class.
 *
 * A row is always written at its kind's current version, and read at that
 * version or at an earlier one the row codec's `UPGRADES` steps up from: a
 * lower stored version is an earlier build's row (`DatabaseRowEarlier`, its
 * whole run listed as written by an earlier build), never damaged or
 * silently stripped; a higher one, or a kind this registry lacks and never
 * retired, refuses the whole store (`storeGate`) and is never rewritten. A
 * kind's version is bumped when an older build's row would read wrong (or
 * fail); a bump past a version a release wrote adds its step to `UPGRADES`,
 * which converts the data as it is read and never the stored row.
 *
 * The release watermark is the schemas frozen at a release: a version
 * frozen there never changes in place.
 */
// The frozen schemas live in `config/storage/frozen/`, written by
// `npm run storage:freeze` at a release and checked by `rowVersions.vitest.ts`.
import type { SessionRowDraft } from './sessionEvent';

interface RowKind {
  /** The version this build writes and reads. */
  readonly version: number;
  /**
   * Where the listing keeps the kind's newest row: under the kind's own
   * type, under a key shared with the rows that update the same thing, or
   * nowhere. A request's pair and a follow-up's pair (`pending`) each
   * update the one entry the opening row keyed (`pendingKeyOf`), which the
   * closing row drops; the lifecycle pair (`run.start`, `run.removed`)
   * updates one existence, so a deletion marker's commit outranks a
   * replayed `run.start` below it, which makes the marker final under
   * every read.
   * The run history and the transcript tier but `context.state` (the
   * run's context gauge, read from its newest row) are listed nowhere: a
   * cold initial load would pull the newest one of every run into every
   * renderer for no reader. `run.position` is listed: the phase is read
   * from it, so a listing without it would paint every waiting run as
   * ready.
   */
  readonly listing: 'none' | 'own' | 'pending' | 'lifecycle';
}

const V1 = { version: 1 } as const;

/**
 * The row kinds this build deleted from `ROW_KINDS`, each with what its rows
 * fed. A store that holds one is not a newer build's, and the rest of the
 * store opens. A `display` row fed only what a view showed: it is skipped on
 * read (logged once) and its run resumes, since no decision of the run was
 * made from it. An `execution` row fed a decision the run made (its
 * context, a retry permit, a request, its result): its run reads as an
 * earlier build's (`DatabaseRowEarlier`), shown read-only, since resuming
 * without it would continue from a different state. A kind moves here from
 * `ROW_KINDS` in the change that deletes it; every kind ever stored is
 * listed in `config/storage/row-kinds-ever.json`, which never shrinks.
 */
export const RETIRED_ROW_KINDS: ReadonlyMap<string, 'display' | 'execution'> =
  new Map([
    // A completed turn's tool-call count, which only the view showed.
    ['conversation.progress', 'display'],
    // A run's model switch, projected from the `run.config` that carries it.
    ['run.model', 'display'],
    // A plugin's labelled section, which only the view showed.
    ['stage.start', 'display'],
    ['stage.end', 'display'],
    // An external inquiry thread's state: an open request.
    ['inquiryThreadUpdated', 'execution'],
    // A compaction of the model context.
    ['model.compaction', 'execution'],
    // The human retry permit a restart read back.
    ['model.retry', 'execution'],
    // A document round's outputs: the run's files.
    ['output.produced', 'execution'],
    // A child's parent edge severed by its parent's stop, which decided
    // where its end delivered and the grants it kept.
    ['run.detach', 'execution'],
    // A goal run's plan.
    ['run.fact', 'execution'],
    // The loop state a resume continued from.
    ['run.snapshot', 'execution'],
    // A child's turns, waits and result manifest, which its resume and its
    // parent's call read: a child is a run that ends, its `run.end` the
    // result.
    ['child.turn', 'execution'],
    ['child.park', 'execution'],
    ['run.result', 'execution'],
    // An approval request's binding to its tool call.
    ['tool.binding', 'execution'],
    // The script engine's journal, plan, script, calls and attempts.
    ['workflow.attempt', 'execution'],
    ['workflow.call', 'execution'],
    ['workflow.journal', 'execution'],
    ['workflow.plan', 'execution'],
    ['workflow.script', 'execution'],
  ]);

/** Why a plugin fact is read uninterpreted: no plugin of this process
 *  registers its kind. Its row stays as written; the store and an imported
 *  trace read it with this reason (`unavailable`), its value and version
 *  unchanged, and a run holding one does not resume here. */
export const unavailableFactReason = (fact: {
  readonly plugin: string;
  readonly kind: string;
}): string =>
  `Plugin "${fact.plugin}" is unavailable: nothing loaded here registers its fact kind ${fact.kind}, so the fact is kept as written and not interpreted.`;

/** The version every current-value family writes and reads
 *  (each `ValueFamily`). */
export const CURRENT_VALUE_VERSION = 1;

/** Every case of `SessionRowDraftSchema`: a new case without an entry, its
 *  version and its listing class, does not compile. */
export const ROW_KINDS: Readonly<Record<SessionRowDraft['type'], RowKind>> =
  Object.freeze({
    // v2: a run's grants carry no `never` limit.
    // v3: no worktree (the working directory is the run config's), and a
    // fork's provenance names no kind.
    'run.start': Object.freeze({ version: 3, listing: 'lifecycle' }),
    'run.activate': Object.freeze({ ...V1, listing: 'own' }),
    // v2: run config no longer carries attached memory paths.
    // v3: nor output files or the launching app's own record.
    'run.config': Object.freeze({ version: 3, listing: 'own' }),
    'run.stop': Object.freeze({ ...V1, listing: 'own' }),
    'run.end': Object.freeze({ ...V1, listing: 'own' }),
    'run.removed': Object.freeze({ ...V1, listing: 'lifecycle' }),
    // v2: a priced title's usage has no surface or response time.
    'run.description': Object.freeze({ version: 2, listing: 'own' }),
    'plugin.fact': Object.freeze({ ...V1, listing: 'own' }),
    // v2: a script delivery's files are paths, with no line counts.
    'followup.queued': Object.freeze({ version: 2, listing: 'pending' }),
    // v2: a disposition is its kind alone, with no turn or reason.
    'followup.consumed': Object.freeze({ version: 2, listing: 'pending' }),
    // v2: proposals no longer carry attached memory paths.
    // v3: a user question stores no nulls and states both of its switches.
    // v4: a tool edit's line counts are one `lineChanges` record.
    'request.opened': Object.freeze({ version: 4, listing: 'pending' }),
    // v2: a retry's credentials are `personal` or absent.
    'request.decided': Object.freeze({ version: 2, listing: 'pending' }),
    // v2: a run's grants carry no `never` limit.
    'approval.policy': Object.freeze({ version: 2, listing: 'own' }),
    'run.position': Object.freeze({ ...V1, listing: 'own' }),
    // v2: no `fileList` message; a script delivery's files are paths.
    // v3: no `toolUse` message; a tool card is its call's rows.
    // v4: a user message marks a script delivery, not its summary.
    log: Object.freeze({ version: 4, listing: 'none' }),
    'tool.start': Object.freeze({ ...V1, listing: 'none' }),
    'tool.end': Object.freeze({ ...V1, listing: 'none' }),
    usage: Object.freeze({ ...V1, listing: 'none' }),
    'context.state': Object.freeze({ ...V1, listing: 'own' }),
    // v2: a stream is a model's thinking or its answer.
    'stream.start': Object.freeze({ version: 2, listing: 'none' }),
    'stream.end': Object.freeze({ ...V1, listing: 'none' }),
    'response.finalized': Object.freeze({ ...V1, listing: 'none' }),
    // v2: a report is its text, never null.
    'run.report': Object.freeze({ version: 2, listing: 'own' }),
    'process.output': Object.freeze({ ...V1, listing: 'none' }),
    'process.exit': Object.freeze({ ...V1, listing: 'own' }),
    'followup.closed': Object.freeze({ ...V1, listing: 'own' }),
    // v2: a call's dispatch fact names no duplicate, and no append is a
    // blank-turn continuation.
    // v3: a priced row's usage has no surface or response time.
    'model.message': Object.freeze({ version: 3, listing: 'none' }),
    // v2: a union on its cause. v3: a compaction's usage has no surface or
    // response time. v4: a summary or an agent's replacement is marked by
    // its message's `kind`, not read off its text.
    'context.edit': Object.freeze({ version: 4, listing: 'none' }),
    'tool.intent': Object.freeze({ ...V1, listing: 'none' }),
    // v2: a script's host function's call names no card (`logId` null).
    'script.call': Object.freeze({ version: 2, listing: 'none' }),
    // v3: no `duplicate` disposition. v4: a script's host function
    // (`searchTools()`, `describeTool()`) answers in `value`, not `output`.
    // v5: `skipped` in place of `disposition`, whose other two values
    // restated `result.status`. v6: a `context` replacement is the
    // result's `contextEdit`, not read off its `value` by the tool's name.
    // v7: a submitted output is marked `submitsOutput`, not read off the
    // `submit_output` tool's name.
    'tool.result': Object.freeze({ version: 7, listing: 'none' }),
    // v2: a pinned hook states its plugin, revision, id and event, not one
    // string the resume parsed.
    'tools.offered': Object.freeze({ version: 2, listing: 'none' }),
    // The recorded request a blob holds is part of this kind's shape, its
    // controls as each protocol prepares them: a resumed background turn is
    // rebuilt from it, so a change to it is a version, never only new
    // digests (`rowVersions.vitest.ts` holds it at a release).
    'context.blob': Object.freeze({ ...V1, listing: 'none' }),
    'hook.outcome': Object.freeze({ ...V1, listing: 'none' }),
  });

/**
 * The listing type the session view keys `latest` by, from the kind's listing
 * class, or null for a kind the listing leaves out. `plugin.fact` holds several
 * kinds on one type, so it is read grouped by kind as well (`listingKeyOf`,
 * `Database`).
 */
export function listingTypeOf(
  event: Pick<SessionRowDraft, 'type'>,
): string | null {
  const { listing } = ROW_KINDS[event.type];
  if (listing === 'none') return null;
  return listing === 'own' ? event.type : listing;
}
