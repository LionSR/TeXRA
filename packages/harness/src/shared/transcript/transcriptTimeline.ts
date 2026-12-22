/**
 * A run's transcript as its renderers lay it out: each stage with the rows
 * it holds, among the rows no stage holds, in first-appearance order. The
 * transcript update numbers stages and rows from one sequence (`seqNo`) and keeps both in
 * that order, so the layout is one pass over data the view carries.
 */
import type { Stage } from '@shared/schemas';

import type { TranscriptRow } from './transcriptRow';

/** One entry of the layout: a row no stage holds, or a stage and its rows. */
export type TimelineEntry<
  Row extends Pick<TranscriptRow, 'id' | 'seqNo' | 'stageId'>,
  S extends Stage = Stage,
> =
  | { readonly kind: 'row'; readonly row: Row }
  | { readonly kind: 'stage'; readonly stage: S; readonly rows: Row[] };

/** The transcript's stages, each with its rows, among its other rows. */
export function transcriptTimeline<
  Row extends Pick<TranscriptRow, 'id' | 'seqNo' | 'stageId'>,
  S extends Stage,
>(transcript: {
  readonly rows: readonly Row[];
  readonly stages: readonly S[];
}): TimelineEntry<Row, S>[] {
  const entries: TimelineEntry<Row, S>[] = [];
  const stages = transcript.stages.map((stage) => {
    const rows: Row[] = [];
    return { kind: 'stage', stage, rows } as const;
  });
  const members = new Map(stages.map(({ stage, rows }) => [stage.id, rows]));
  let next = 0;
  // Entries can refer to their stage's rows before the last member arrives.
  // This keeps loose rows in sequence without storing a second list of them.
  for (const row of transcript.rows) {
    const held =
      row.stageId === undefined ? undefined : members.get(row.stageId);
    if (held) {
      held.push(row);
      continue;
    }
    for (
      let entry = stages[next];
      entry && entry.stage.seqNo < row.seqNo;
      entry = stages[++next]
    )
      entries.push(entry);
    entries.push({ kind: 'row', row });
  }
  return entries.concat(stages.slice(next));
}
