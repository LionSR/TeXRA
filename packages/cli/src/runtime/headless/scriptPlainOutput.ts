// Third-party imports
import { Effect } from 'effect';

// Local imports - session and script display
import type { Session } from '@texra-ai/worldline';
import {
  type RunId,
  changedRunIds,
  collapseWhitespace,
  descendantRuns,
  runViewOf,
  transcriptOf,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import {
  extendsTranscript,
  isScriptCall,
  scriptStages,
} from '@texra-ai/worldline/transcript';
import { STATUS_DIAMOND } from '@cli/tui/ui/glyphs';
import { safeTerminalText } from '../terminal/terminalText';
import { runStatus } from '@ui/copy/runStatus';
import { scriptCallLine, scriptStageSummary } from '@ui/copy/scriptStage';

/**
 * Hold the transcripts that contribute to plain output. A section, a call
 * and a script's outcome each print once per change to their visible line.
 */
export const scriptPlainOutput = Effect.fn('scriptPlainOutput')(function* (
  session: Pick<Session, 'view'>,
  runId: RunId,
  writeLine: (line: string) => void,
) {
  // A short script can start and finish in one commit. Select the root
  // before that commit so its last view already holds the calls.
  const interest = yield* session.view.subscribe([runId]);
  type Lines = Map<string, string>;
  const printed = new Map<RunId, Lines>();
  let ids: readonly RunId[] = [];
  let last: SessionView | undefined;
  return Effect.fnUntraced(function* (snapshot: SessionView) {
    const { listing: view } = snapshot;
    const priorSnapshot = last;
    const previous = priorSnapshot?.listing;
    if (
      previous === view &&
      priorSnapshot?.subscriptions === snapshot.subscriptions &&
      priorSnapshot.cursor === snapshot.cursor
    )
      return;
    last = snapshot;
    const changes = changedRunIds(previous, view);
    const touched = new Set<RunId>();
    const cards = new Set<string>();
    if (!changes) {
      const hadChildren = ids.length > 1;
      ids = [...descendantRuns(view, runId).values()]
        .filter((run) => run.identity.kind === 'script' || run.id === runId)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((run) => run.id);
      const selected = new Set(ids);
      for (const id of printed.keys())
        if (!selected.has(id)) printed.delete(id);
      if (hadChildren || ids.length > 1)
        yield* interest.set(ids.length ? ids : [runId]);
    } else {
      for (const id of changes) {
        const launch = runViewOf(view, id)?.launch;
        if (launch?.card != null) {
          cards.add(launch.card);
          touched.add(launch.id);
        }
        touched.add(id);
      }
    }
    for (const id of ids) {
      const transcript = transcriptOf(snapshot, id);
      const priorTranscript = priorSnapshot && transcriptOf(priorSnapshot, id);
      if (
        !transcript ||
        (changes &&
          !touched.has(id) &&
          priorTranscript === transcript &&
          previous?.requests === view.requests)
      )
        continue;
      const run = runViewOf(view, id);
      if (!run) continue;
      const before = runViewOf(previous, id);
      const old = printed.get(id);
      const { rows, stages } = transcript;
      // Only open stages have independent lines. A new stage or a close
      // needs all attempts for its totals. Reordering also changes headings.
      let update: Parameters<typeof scriptStages>[0] | undefined;
      if (
        changes &&
        old &&
        before &&
        previous?.requests === view.requests &&
        priorTranscript?.stages === stages &&
        before.outcome === run.outcome &&
        rows.length >= priorTranscript.rows.length
      ) {
        const prior = priorTranscript.rows;
        const changed = [];
        const affected = new Set<string>();
        let complete = false;
        const from =
          !cards.size && extendsTranscript(priorTranscript, transcript)
            ? prior.length
            : 0;
        for (let i = from; i < rows.length; ++i) {
          const row = rows[i];
          const last = prior[i];
          if (last === row && !cards.has(row.id)) continue;
          if (
            last &&
            isScriptCall(last) &&
            (!isScriptCall(row) ||
              last.id !== row.id ||
              last.stageId !== row.stageId ||
              last.section !== row.section)
          ) {
            complete = true;
            break;
          }
          if (!isScriptCall(row)) continue;
          changed.push(row);
          affected.add(row.stageId);
        }
        if (!complete) {
          if (!changed.length) continue;
          const selected = stages.filter((stage) => affected.has(stage.id));
          if (selected.every((stage) => stage.end === null))
            update = {
              childIds: run.childIds,
              transcript: { stages: selected, rows: changed },
            };
        }
      }
      const lines: Lines = update && old ? old : new Map();
      const print = (key: string, line: string) => {
        if (lines.get(key) === line) return;
        if (old?.get(key) !== line)
          writeLine(collapseWhitespace(safeTerminalText(line)));
        lines.set(key, line);
      };
      for (const stage of scriptStages(
        update ?? { childIds: run.childIds, transcript },
        view,
      )) {
        for (const call of stage.calls) {
          if (call.section !== null)
            print(
              `${stage.id}:section:${call.section}`,
              `${STATUS_DIAMOND} ${call.section}`,
            );
          print(call.id, scriptCallLine(call));
        }
        if (stage.outcome !== null) {
          const summary = scriptStageSummary(stage);
          if (summary) print(`${stage.id}:total`, `Script total: ${summary}`);
        }
      }
      if (run.outcome !== null && run.identity.kind === 'script')
        print('outcome', `${runStatus(run).word}: ${run.identity.title}`);
      printed.set(id, lines);
    }
  });
});
