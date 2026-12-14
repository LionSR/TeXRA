import { Number as Num, Record as EffectRecord, Result, Schema } from 'effect';
import {
  type FinishedToolResult,
  type ScriptTally,
  type StoredMessage,
} from '@shared/schemas';
import { formatClippedList, joinFacts } from '@utils/text/stringUtils';

const CALL_FILE_PREVIEW_LIMIT = 3;

/**
 * The files one issued call was handed, as a single clause: the editable
 * inputs by name (bounded), then how many read-only context/media files ride
 * along; undefined when it was handed none.
 */
export function formatScriptCallFiles(files: {
  readonly input: readonly string[];
  readonly context: readonly string[];
  readonly media: readonly string[];
}): string | undefined {
  return (
    joinFacts([
      files.input.length > 0 &&
        formatClippedList(files.input, CALL_FILE_PREVIEW_LIMIT),
      files.context.length > 0 && `${files.context.length} context`,
      files.media.length > 0 && `${files.media.length} media`,
    ]) || undefined
  );
}

/** The outcomes a tally counts, in the order it reads them. */
const TALLY_OUTCOMES = EffectRecord.keys({
  ok: true,
  failed: true,
  cancelled: true,
  skipped: true,
} satisfies Record<keyof ScriptTally, true>);

/** How many calls a tally counts: every call ended under one outcome. */
export const tallyTotal = (tally: ScriptTally): number =>
  Num.sumAll(TALLY_OUTCOMES.map((key) => tally[key]));

/** `6 ok · 1 failed · 1 cancelled` — the one spelling of a tally, by outcome,
 *  so no count can read as "done" beside a failure it includes. */
export function formatScriptTally(tally: ScriptTally): string {
  return (
    joinFacts(
      TALLY_OUTCOMES.filter((key) => tally[key] > 0).map(
        (key) => `${tally[key]} ${key}`,
      ),
    ) || 'no calls'
  );
}

/** The line a finished script's output puts before the value it returned.
 *  The script tool writes it and the script card's sections read past it. */
export const SCRIPT_RETURNED_HEADING = 'The script returned:';

const decodeJson = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Json),
);

/** The value a script's output says it returned: the indented JSON the
 *  script tool writes after {@link SCRIPT_RETURNED_HEADING}, which no blank
 *  line interrupts, before its log. None when the output holds none (a
 *  failure, a value that is not JSON, an output cut to its size cap). */
function returnedValue(output: string): Schema.Json | undefined {
  const at = output.indexOf(`${SCRIPT_RETURNED_HEADING}\n`);
  if (at === -1) return undefined;
  const [json = ''] = output
    .slice(at + SCRIPT_RETURNED_HEADING.length + 1)
    .split('\n\n', 1);
  const value = decodeJson(json);
  return Result.isSuccess(value) ? value.success : undefined;
}

/**
 * The results a delivering `append` alone holds (`closes`, a model's
 * `script` calls'), each with the card it closes: what the model was given,
 * its first part's text, as the call's output and the value it says the
 * script returned, or, for a failed call, as its error.
 */
export const deliveredResults = ({
  closes = [],
  messages: [group],
}: {
  readonly closes?: readonly {
    readonly callOrdinal: number;
    readonly logId: string;
    readonly skipped?: true;
  }[];
  readonly messages: readonly StoredMessage[];
}): readonly {
  readonly callOrdinal: number;
  readonly logId: string;
  readonly skipped: boolean;
  readonly result: FinishedToolResult;
}[] => {
  const results = group?.role === 'tool' ? group.results : [];
  return closes.flatMap(({ callOrdinal, logId, skipped = false }) => {
    const delivered = results.find((r) => r.callOrdinal === callOrdinal);
    if (delivered === undefined) return [];
    const [first] = delivered.content;
    const text = first?.kind === 'text' ? first.text : '';
    const value = returnedValue(text);
    return [
      {
        callOrdinal,
        logId,
        skipped,
        result:
          delivered.status === 'error'
            ? { status: 'error', error: text }
            : {
                status: 'executed',
                output: text,
                ...(value !== undefined && { value }),
              },
      },
    ];
  });
};
