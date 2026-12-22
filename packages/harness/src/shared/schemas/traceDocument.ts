import { Schema } from 'effect';

import { RunIdSchema } from './identifiers';
import { unavailableFactReason } from './rowVersions';
import { RunRecordFieldsSchema } from './runRecords';
import { DisplayRowSchema } from './sessionEvent';

/**
 * One finished run as a static viewer replays it: the run aggregate's own
 * display events in commit order, the same rows the live feed delivers to a
 * subscriber. Nothing is projected on the way out and nothing is
 * reconstructed on the way in.
 *
 * The exporter changes two things on the way out: the creation row carries
 * no parent and takes no follow-ups, because an exported file has no siblings
 * and no writable host, and a decision keeps its action but not its content.
 */
export const TraceDocumentSchema = Schema.Struct({
  runId: RunIdSchema,
  events: Schema.Array(DisplayRowSchema),
});

/** A run's exported trace ({@link TraceDocumentSchema}). */
export type TraceDocument = Readonly<typeof TraceDocumentSchema.Type>;

/** Why a run has no trace to export: the store holds no record for it
 *  (`no_record`), or its history holds no display row (`no_rows`). */
export const TraceMissingSchema = Schema.Literals(['no_record', 'no_rows']);

/** What a run's trace export answers: the run's document and its record, or
 *  why it has none. */
export const AssembleTraceResultSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal('ok'),
    trace: TraceDocumentSchema,
    record: RunRecordFieldsSchema,
  }),
  Schema.Struct({ status: TraceMissingSchema }),
]);

/** What a run's trace export answers (`AssembleTraceResultSchema`). */
export type AssembleTraceResult = typeof AssembleTraceResultSchema.Type;

/**
 * A parsed trace with each plugin fact kept as written and marked
 * `unavailable`, as the store reads a fact no loaded plugin registers: a
 * static viewer loads none.
 */
export function readTraceFacts(document: TraceDocument): TraceDocument {
  const events = document.events.map((event) =>
    event.type === 'plugin.fact'
      ? // The exporting build's reason is not this build's.
        { ...event, unavailable: unavailableFactReason(event) }
      : event,
  );
  return { ...document, events };
}
