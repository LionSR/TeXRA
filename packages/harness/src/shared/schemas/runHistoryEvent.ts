/**
 * Payloads for the run-history cases of `SessionRowDraftSchema`. Shapes only:
 * the cases themselves live in `sessionEvent.ts`, which is the single
 * vocabulary the publisher, the run state and the session view switch over.
 *
 * Every case nests its payload under one key rather than spreading
 * `.fields` into `durable()`. `durable` builds a plain `Schema.Struct`, and
 * spreading a struct's fields drops every struct-level `.check`, which would
 * make the cross-field invariants below decorative at the one boundary where
 * persisted data is validated.
 *
 * No payload references a `commit`. Response identity is a runtime-minted
 * uuid, so no persisted row ever names an ordinal the publisher has not
 * assigned, `RunCell.append` needs no intra-batch reference resolution, and this
 * module needs no import from `sessionEvent.ts` (which imports it).
 */
import { Array as Arr, Schema, Struct } from 'effect';

import { Sha256Schema } from './identifiers';
import { RunInputSchema } from './runInput';
import { TokenUsageStatsSchema } from './usage';
import {
  StoredMessageSchema,
  StoredOperationSchema,
  StoredOriginSchema,
  StoredTurnSchema,
  type StoredMessage,
} from './storedTurn';
import {
  FinishedAttachmentSchema,
  FinishedToolResultSchema,
  type FinishedToolResult,
} from './toolResult';
import { NonNegativeIntSchema, PositiveIntSchema } from './nonNegativeInt';

/* ------------------------------------------------------------------ ids */

/**
 * One completed provider turn. Runtime-minted when the response row is
 * authored: durable, stable across compaction and branching, and needing no
 * commit resolution. A commit identifies a row; this identifies a response.
 */
const ResponseIdSchema = Schema.String.check(Schema.isUUID());

/**
 * One model invocation and the attempt that answered it. `attempt` increases
 * only for a retry of the same invocation, which the invoker keeps in
 * memory: no row records an attempt that failed.
 */
const InvocationRefSchema = Schema.Struct({
  invocationId: Schema.String.check(Schema.isUUID()),
  attempt: PositiveIntSchema,
});
export type InvocationRef = typeof InvocationRefSchema.Type;

/** The canonical call key: `providerCallId`, never null, so a completed
 *  turn cannot carry a call without an identity. */
const CallIdSchema = Schema.NonEmptyString;

/* ---------------------------------------------------------- run.position */

const PositionAtSchema = Schema.Literals([
  'turn.ready',
  'turn.begin',
  'waiting',
]);
export type PositionAt = typeof PositionAtSchema.Type;

/** Where the loop stands (`at`, not "step": a step is one model call) and
 *  the turn it stands in, at each point no other row marks: the run state
 *  reads it as `RunState.at` (inside a turn, the `response` and the
 *  delivering `append` move it on), and the view as `RunView.position`. A
 *  turn ends at the `waiting` its boundary writes; how it ended is not here:
 *  a turn's outcome is a loop fact, and the run's own end is its `run.end`
 *  row. */
export const RunPositionPayloadSchema = Schema.Struct({
  at: PositionAtSchema,
  turn: NonNegativeIntSchema,
});

/* ---------------------------------------------------------- model.message */

/** What a response row stamps for each of its local calls at append time,
 *  so the run state and the resume rule stay data-only and need no tool
 *  registry. One entry per local-call part of the response, in content
 *  order; the call's id and tool are that part's ({@link responseCalls}). */
const CallDispatchSchema = Schema.Struct({
  lane: Schema.Literals(['parallel', 'barrier', 'own']),
  /** The call's card id, minted with the response: the response opens the
   *  card under it, and the call's result closes it. */
  logId: Schema.NonEmptyString,
});
/** What a response row stamps for one call ({@link CallDispatchSchema}). */
export type CallDispatch = typeof CallDispatchSchema.Type;

/** One call's dispatch facts: its id and tool with what was stamped for
 *  it. A `handed-down` row stores them whole, having no turn to name the
 *  call. */
const DispatchFactsSchema = CallDispatchSchema.mapFields(
  Struct.assign({ callId: CallIdSchema, toolName: Schema.NonEmptyString }),
);
/** How one tool call of a response is dispatched ({@link DispatchFactsSchema}). */
export type DispatchFacts = typeof DispatchFactsSchema.Type;

export const ModelMessagePayloadSchema = Schema.Union([
  /** The commit barrier: the accepted remote operation, committed before
   *  `observe` is called, with the request it was submitted as, which a
   *  resume observes it under. `deadlineAtMs` is the limit accepted with the
   *  submission, never one recomputed from current settings; the package
   *  produces neither it nor an attempt, so both ride the envelope. */
  Schema.Struct({
    kind: Schema.Literal('accepted'),
    invocation: InvocationRefSchema,
    /** What it was submitted as: the request's recorded context
     *  (`recordedRequest.ts`), a blob, and the binding's origin. */
    request: Sha256Schema,
    origin: StoredOriginSchema,
    /** Sent without the provider continuation, which the vendor had lost:
     *  the resend after a lost chain. */
    unchained: Schema.optional(Schema.Literal(true)),
    operation: StoredOperationSchema,
    deadlineAtMs: PositiveIntSchema,
  }),
  /** The accepted operation is not observed again: a user stop cancelled
   *  it, as the provider confirmed, or observing it failed. A resume sends
   *  the turn anew. A cancel not confirmed leaves no row, and the operation
   *  stays observable. */
  Schema.Struct({
    kind: Schema.Literal('retired'),
    invocation: InvocationRefSchema,
  }),
  /**
   * A completed provider turn, committed once and reused after restart.
   * `turn` is the storage-owned `StoredTurnSchema`: ordered content, the
   * complete call list, finish reason and observed token counts, with its
   * signatures, encrypted reasoning, native evidence and continuation kept
   * as opaque provider evidence.
   */
  Schema.Struct({
    kind: Schema.Literal('response'),
    responseId: ResponseIdSchema,
    invocation: InvocationRefSchema,
    turn: StoredTurnSchema,
    calls: Schema.Array(CallDispatchSchema),
    /**
     * The run's priced usage for this turn, stamped by the writer at append
     * beside `calls`, exactly as the dispatch facts are. `turn.usage` is the
     * package's observation: token counts only, with no runtime price or
     * route. The run's cost is a runtime fact, so the row carries the
     * `TokenUsageStats` the handler priced for this invocation, which
     * `pricedUsage` reads for every sum of a run's spend. `null` only when
     * the provider reported no usage.
     * The rows are the only carrier.
     */
    usage: Schema.NullOr(TokenUsageStatsSchema),
  }),
  /** The call the app hands a script's run: no model, attempt or usage. */
  Schema.Struct({
    kind: Schema.Literal('handed-down'),
    responseId: ResponseIdSchema,
    call: DispatchFactsSchema,
    argumentsText: Schema.String,
  }),
  /**
   * Canonical messages appended to history, verbatim. When
   * `sourceResponse` is set the row carries ONLY the result group
   * (and any accompanying user message). The assistant message is derived
   * by the run state from the pending response's own row, so the paid turn is
   * stored once on an aggregate that never rewrites and never deletes, and
   * no partial group or independently appended pending assistant enters
   * provider history. `input` is what the appended messages change about
   * what the run answers (a fresh run's opening and a delivery record it
   * here); `reason` names a message the loop appended itself, so the turn's
   * policy is read off the rows: `final-tool` before the forced turn that
   * must submit the structured output. `closes` names the delivered calls
   * whose result is this append alone, each with the card it closes: a
   * model's `script` call stores no `tool.result`, as what the model was
   * given is its output.
   */
  Schema.Struct({
    kind: Schema.Literal('append'),
    messages: Schema.Array(StoredMessageSchema).check(Schema.isMinLength(1)),
    sourceResponse: Schema.NullOr(ResponseIdSchema),
    input: Schema.optional(RunInputSchema),
    reason: Schema.optional(Schema.Literal('final-tool')),
    closes: Schema.optional(
      Schema.Array(
        Schema.Struct({
          callOrdinal: NonNegativeIntSchema,
          logId: Schema.NonEmptyString,
        }),
      ),
    ),
  }),
]).check(
  Schema.makeFilter((p) => {
    if (p.kind !== 'response') return;
    const local = p.turn.content.filter((part) => part.kind === 'local-call');
    if (local.length !== p.calls.length) {
      return {
        path: ['calls'],
        issue:
          'Every local call of the response has exactly one dispatch fact.',
      };
    }
    const ids = new Set(local.map((part) => part.providerCallId));
    if (ids.size !== local.length) {
      return { path: ['turn', 'content'], issue: 'Duplicate call id.' };
    }
    return undefined;
  }),
);

/** A turn's local-call part, as far as its dispatch facts read it. */
interface LocalCallPart {
  readonly kind: 'local-call';
  readonly providerCallId: string;
  readonly name: string;
}

/** The dispatch facts of a response's calls, in content order: each
 *  local-call part's id and tool with what the row stamped for it, which
 *  the payload's schema pairs one to one. */
export const responseCalls = ({
  turn,
  calls,
}: {
  readonly turn: {
    readonly content: readonly ({ readonly kind: string } | LocalCallPart)[];
  };
  readonly calls: readonly CallDispatch[];
}): readonly DispatchFacts[] =>
  Arr.zipWith(
    turn.content.filter(
      (part): part is LocalCallPart => part.kind === 'local-call',
    ),
    calls,
    (part, stamped) => ({
      callId: part.providerCallId,
      toolName: part.name,
      ...stamped,
    }),
  );

/** The results a delivering `append` alone holds (`closes`), each with the
 *  card it closes: what the model was given, its first part's text, as the
 *  call's output or, for a failed call, its error. */
export const deliveredResults = ({
  closes = [],
  messages: [group],
}: {
  readonly closes?: readonly {
    readonly callOrdinal: number;
    readonly logId: string;
  }[];
  readonly messages: readonly StoredMessage[];
}): readonly {
  readonly callOrdinal: number;
  readonly logId: string;
  readonly result: FinishedToolResult;
}[] => {
  const results = group?.role === 'tool' ? group.results : [];
  return closes.flatMap(({ callOrdinal, logId }) => {
    const delivered = results.find((r) => r.callOrdinal === callOrdinal);
    if (delivered === undefined) return [];
    const [first] = delivered.content;
    const text = first?.kind === 'text' ? first.text : '';
    return [
      {
        callOrdinal,
        logId,
        result:
          delivered.status === 'error'
            ? { status: 'error', error: text }
            : { status: 'executed', output: text },
      },
    ];
  });
};

/* ----------------------------------------------------------- context.edit */

/** The messages `[from, to)` of the history an edit applies to. */
const EditRangeSchema = Schema.Struct({
  from: NonNegativeIntSchema,
  to: NonNegativeIntSchema,
}).check(
  Schema.makeFilter(({ from, to }) => from <= to, {
    message: 'An edit range ends before it starts.',
  }),
);

/**
 * The one row that edits the model's view of the run other than by
 * appending. An edit drops the provider-side continuation, which was over
 * the old view, and the offered system text. Its `cause` is what replaced
 * the view:
 *
 * - `compaction`: a summary by a model call replaces `range`. `trigger`
 *   says what asked for it: the threshold (`context-limit`), the user's
 *   `/compact` (`user`), or a request the model's window could not hold
 *   (`overflow`). `usage` is the summary call's priced usage, applied as a
 *   response's (`null` when the call reported none).
 * - `edit`: the agent's own text, through its `context` tool, replaces
 *   `range`.
 * - `fork`: a fork's seed, its run's first view, replaces nothing; it
 *   carries the source's `input` with its messages.
 *
 * Compaction and the agent's edits (`run/compaction.ts`), on the run's own
 * fiber at a request boundary, and the fork seed (`forkRun.ts`), a run's
 * first row, write it, so an edit always applies to the view it was
 * computed from. Whether the result is preparable is the run history's
 * check, at write and cold load: a payload cannot see the history it
 * edits.
 */
export const ContextEditPayloadSchema = Schema.Union([
  Schema.Struct({
    cause: Schema.Literal('compaction'),
    trigger: Schema.Literals(['context-limit', 'user', 'overflow']),
    range: EditRangeSchema,
    messages: Schema.Array(StoredMessageSchema),
    usage: Schema.NullOr(TokenUsageStatsSchema),
  }),
  Schema.Struct({
    cause: Schema.Literal('edit'),
    range: EditRangeSchema,
    messages: Schema.Array(StoredMessageSchema),
  }),
  Schema.Struct({
    cause: Schema.Literal('fork'),
    messages: Schema.Array(StoredMessageSchema),
    input: RunInputSchema,
  }),
]);

/* ------------------------------------------------------------ script.call */

/** The call id of a script run's one call (`AgentConfig.script`): its
 *  nested calls are `script/<seq>`. */
export const SCRIPT_CALL_ID = 'script';

/** The call id of a script's call: the script's own call id and the call's
 *  issue order in it. */
export const scriptCallId = (script: string, seq: number): string =>
  `${script}/${seq}`;

/**
 * One call a `script` call's guest issued: its arguments, which no response
 * carries, and the facts its dispatch needs, committed with the call's first
 * row. It is also the call's card opening: a display read shows the row as
 * the card's `tool.start`, under the script's stage (`stageId`).
 */
export const ScriptCallPayloadSchema = Schema.Struct({
  /** The `script` call of the pending response that issued this one. */
  scriptCallId: CallIdSchema,
  /** Issue order inside the script, from 0. */
  seq: NonNegativeIntSchema,
  /** `<scriptCallId>/<seq>`. */
  callId: CallIdSchema,
  toolName: Schema.NonEmptyString,
  input: Schema.Json,
  /** The card the call opens as its body starts; null for a call of one of
   *  the script's host functions (`searchTools()`, `describeTool()`), which
   *  answers from the catalog and opens none. */
  logId: Schema.NullOr(Schema.NonEmptyString),
  /** The guest's latest `section()` title when it issued the call. */
  section: Schema.NullOr(Schema.String),
}).check(
  Schema.makeFilter((p) => p.callId === scriptCallId(p.scriptCallId, p.seq), {
    message: 'A script call is named by its script and its issue order.',
  }),
);
export type ScriptCallPayload = typeof ScriptCallPayloadSchema.Type;

/* ------------------------------------------------------------ tool.intent */

/** What issued the call whose body an intent starts: a response's dispatch
 *  facts, or the guest of one of its `script` calls (`script.call`). */
const ToolIntentOriginSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('response'),
    responseId: ResponseIdSchema,
  }),
  Schema.Struct({ kind: Schema.Literal('script'), scriptCallId: CallIdSchema }),
]);

/** One call's body starts: committed after its PreToolUse hooks, guard and
 *  approval, so before it nothing of the call ran and after it the body
 *  may. It names the call and nothing else: its tool, input and card are
 *  the row that issued it (the response, or the `script.call`), which
 *  opened its card. */
export const ToolIntentPayloadSchema = Schema.Struct({
  origin: ToolIntentOriginSchema,
  callId: CallIdSchema,
});

/* ------------------------------------------------------------ tool.result */

/**
 * One call's result: what it returned and the attachments captured with
 * it. What the call did to the run (the files it edited, that it ran) is
 * applied from these fields, never restated beside them, and so is what its
 * card shows: a display read shows the row as the `tool.end` of `logId`,
 * with this output and the files `result.edits` names.
 */
export const ToolResultPayloadSchema = Schema.Struct({
  responseId: ResponseIdSchema,
  callId: CallIdSchema,
  /** The card the result closes; null for a call that shows none: a
   *  script's host function, and a call no body ever started
   *  that is reported, not run (left untouched in a recovered response,
   *  after the turn's end, or when its script ended). */
  logId: Schema.NullOr(Schema.NonEmptyString),
  /** The call ended without its body running: reported after the turn's
   *  end, untouched in a recovered response, of unknown outcome, or stopped
   *  by its script's end. Read as a fact, never matched from the English
   *  prose of its error result. Whether any other call executed is its
   *  `result.status`. */
  skipped: Schema.optional(Schema.Literal(true)),
  result: FinishedToolResultSchema,
  attachments: Schema.Array(FinishedAttachmentSchema),
});
export type ToolResultPayload = typeof ToolResultPayloadSchema.Type;
