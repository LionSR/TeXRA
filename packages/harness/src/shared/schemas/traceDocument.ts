import { Result, Schema } from 'effect';

import { factName, RunIdSchema } from './identifiers';
import { GOAL_PLAN_KIND, GOAL_RETIRED_FACT_KINDS } from './plan';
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

/** What a run's trace export answers ({@link AssembleTraceResultSchema}). */
export type AssembleTraceResult = typeof AssembleTraceResultSchema.Type;

/**
 * A parsed trace with each plugin fact checked as the store checks it,
 * against the harness's built-in fact kind (the goal's plan). A fact at
 * another version than its kind's, or whose value the kind's schema
 * rejects, throws, naming it, as does one of a kind its plugin retired:
 * the goal's, or one of `appRetired`, the app's plugins' retired kinds
 * (`Plugin.retiredFactKinds`). Any other fact is kept as written, marked
 * `unavailable`, as the store reads a fact no loaded plugin registers.
 */
export function readTraceFacts(
  document: TraceDocument,
  appRetired: readonly { readonly plugin: string; readonly kind: string }[],
): TraceDocument {
  const retired = new Set(
    [...GOAL_RETIRED_FACT_KINDS, ...appRetired].map(factName),
  );
  const events = document.events.map((event) => {
    if (event.type !== 'plugin.fact') return event;
    // The exporting build's reason is not this build's.
    const { unavailable: _unavailable, ...fact } = event;
    const name = factName(fact);
    const factKind =
      name === factName(GOAL_PLAN_KIND) ? GOAL_PLAN_KIND : undefined;
    if (retired.has(name))
      throw new Error(
        `the plugin fact ${name} was written by an earlier build; this build no longer reads it.`,
      );
    if (factKind === undefined)
      return { ...fact, unavailable: unavailableFactReason(fact) };
    if (fact.version !== factKind.version)
      throw new Error(
        `the plugin fact ${name} is at version ${fact.version}; this build reads ${factKind.version}.`,
      );
    const parsed = Schema.decodeUnknownResult(factKind.schema)(fact.value);
    if (Result.isFailure(parsed))
      throw new Error(
        `the plugin fact ${name} does not match its schema:\n${parsed.failure.message}`,
      );
    return fact;
  });
  return { ...document, events };
}
