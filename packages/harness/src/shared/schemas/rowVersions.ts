/**
 * The registry of the session store's row kinds. Each kind the store holds
 * carries the version this build writes and reads, and where the listing
 * keeps its newest row. The session store's row codec is the one reader of
 * the version; `listingTypeOf` reads the listing class.
 *
 * A row is always written at its kind's current version and read at that
 * version only. A stored row at another version, or of a kind this registry
 * lacks, is skipped on read with a warning, and its run reads and resumes
 * from the rest: bump a kind's version when an older build's row would read
 * wrong, and delete a kind outright. Nothing converts a stored row.
 */
import type { SessionRow, SessionRowDraft } from './sessionEvent';

interface RowKind {
  /** The version this build writes and reads. */
  readonly version: number;
  /**
   * Where the listing keeps the kind's newest row: under the kind's own
   * type, under a key shared with the rows that update the same thing, or
   * nowhere. A follow-up's pair (`pending`) updates the one entry the
   * opening row keyed (`listingKeyOf`). Its consumption is final. The
   * lifecycle pair (`run.start`, `run.removed`)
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

/** Why a plugin fact is read uninterpreted: no plugin of this process
 *  registers its kind. Its row stays as written; the store and an imported
 *  trace read it with this reason (`unavailable`), its value and version
 *  unchanged, and a run holding one does not resume here. */
export const unavailableFactReason = (fact: {
  readonly plugin: string;
  readonly kind: string;
  readonly version: number;
}): string =>
  `Plugin "${fact.plugin}" is unavailable for fact "${fact.kind}" version ${fact.version}. The stored value is preserved.`;

/** Every case of `SessionRowDraftSchema`: a new case without an entry, its
 *  version and its listing class, does not compile. */
export const ROW_KINDS: Readonly<Record<SessionRowDraft['type'], RowKind>> =
  Object.freeze({
    'run.start': Object.freeze({ version: 3, listing: 'lifecycle' }),
    'run.activate': Object.freeze({ ...V1, listing: 'own' }),
    'run.config': Object.freeze({ version: 3, listing: 'own' }),
    'run.stop': Object.freeze({ ...V1, listing: 'own' }),
    'run.end': Object.freeze({ ...V1, listing: 'own' }),
    'run.removed': Object.freeze({ ...V1, listing: 'lifecycle' }),
    'run.description': Object.freeze({ version: 2, listing: 'own' }),
    'plugin.fact': Object.freeze({ ...V1, listing: 'own' }),
    'followup.queued': Object.freeze({ version: 3, listing: 'pending' }),
    'followup.consumed': Object.freeze({ version: 2, listing: 'pending' }),
    'followup.paused': Object.freeze({ ...V1, listing: 'own' }),
    'followup.suggested': Object.freeze({ ...V1, listing: 'own' }),
    'approval.policy': Object.freeze({ version: 2, listing: 'own' }),
    'run.position': Object.freeze({ ...V1, listing: 'own' }),
    log: Object.freeze({ version: 4, listing: 'none' }),
    'tool.start': Object.freeze({ ...V1, listing: 'none' }),
    'tool.end': Object.freeze({ ...V1, listing: 'none' }),
    usage: Object.freeze({ ...V1, listing: 'none' }),
    'context.state': Object.freeze({ ...V1, listing: 'own' }),
    'run.report': Object.freeze({ version: 2, listing: 'none' }),
    'process.output': Object.freeze({ ...V1, listing: 'none' }),
    'model.message': Object.freeze({ version: 3, listing: 'none' }),
    'context.edit': Object.freeze({ version: 4, listing: 'none' }),
    'tool.intent': Object.freeze({ ...V1, listing: 'none' }),
    'script.call': Object.freeze({ version: 2, listing: 'none' }),
    'tool.result': Object.freeze({ version: 7, listing: 'none' }),
    'tools.offered': Object.freeze({ version: 2, listing: 'none' }),
    // The recorded request a blob holds is part of this kind's shape, its
    // controls as each protocol prepares them: a resumed background turn is
    // rebuilt from it, so a change to it is a version, never only new
    // digests.
    'context.blob': Object.freeze({ ...V1, listing: 'none' }),
  });

/**
 * The listing type the session view keys `latest` by, from the kind's listing
 * class, or null for a kind the listing leaves out, and for a response a
 * display read shows, which no row stores. `plugin.fact` holds several
 * kinds on one type, so it is read grouped by kind as well (`listingKeyOf`,
 * `Database`).
 */
export function listingTypeOf(
  event: Pick<SessionRowDraft | SessionRow, 'type'>,
): string | null {
  if (event.type === 'response') return null;
  const { listing } = ROW_KINDS[event.type];
  if (listing === 'none') return null;
  return listing === 'own' ? event.type : listing;
}
