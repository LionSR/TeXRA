/**
 * What a run answers and what it produced, read from the rows that record
 * them: its input (system text, activated skills, memory misses),
 * the files its calls read and edited and how many ran, its structured output,
 * and where its turn policy stands (the final-tool nudge). The row handlers
 * in `runState.ts` and `turnRowHandlers.ts` set these fields, so the loop
 * reads them off the same state on the live path and on resume. The consumed follow-up is here too, as its writers commit it; the
 * rules for which pending rows a run reads are the reader's
 * (`agent/followUp/FollowUpReader.ts`).
 */
import { truncateWithEllipsis } from '@utils/text/stringUtils';
import type { Schema } from 'effect';
import { type ApprovalGrants } from '@shared/approvalBypassKind';
import {
  type ContextReplaceSchema,
  type DispatchFacts,
  type FollowUpContent,
  type FollowUpDisposition,
  type FollowUpMessage,
  type RunBinding,
  type RunId,
  type RunIdentity,
  type RunInput,
  type RunParent,
  type RunProvenance,
  type ScriptCallPayload,
  type SessionRow,
  type SessionRowDraft,
  type ToolResultPayload,
} from '@shared/schemas';

import { byId } from './runRows';
import type { RunHistoryDraft, RunInputDraft } from './runState';
import type { PendingResponse } from './inFlight';

/** A turn's parts as the package's turn and its stored copy both carry
 *  them. */
interface TurnParts {
  readonly content: readonly (
    | {
        readonly kind: 'message';
        readonly content: readonly { readonly text: string }[];
      }
    | {
        readonly kind: 'reasoning';
        readonly summary: readonly { readonly text: string }[];
        readonly content?: readonly { readonly text: string }[];
      }
    | { readonly kind: 'local-call' }
  )[];
}

/** The text a completed model turn or assistant message contains, in order. */
export const turnText = (turn: TurnParts): string =>
  turn.content
    .flatMap((part) =>
      part.kind === 'message' ? part.content.map((piece) => piece.text) : [],
    )
    .join('');

/** The reasoning a completed model turn shows, its content or else its
 *  summary, one part to a line. */
export const turnReasoning = (turn: TurnParts): string =>
  turn.content
    .flatMap((part) =>
      part.kind === 'reasoning'
        ? (part.content ?? part.summary).map((piece) => piece.text)
        : [],
    )
    .join('\n');

/** The key of a call among a run's calls: its id within the response that
 *  issued it, as a provider reuses call ids across responses. */
export const callKey = (responseId: string, callId: string): string =>
  `${responseId}/${callId}`;

/** What a run answers and produced, as its rows record it. */
export type RunFacts = {
  /** The latest nonempty text from this turn's response rows. A new turn
   *  clears it; tool-only responses, nudges and context edits keep it. */
  readonly answer: string;
  /** The latest value of each field an `append` or a fork's edit recorded. */
  readonly input: RunInput;
  /** The workspace files the run's calls edited, first edit first. */
  readonly edited: readonly string[];
  /** Results `executed` or `failed`: tool bodies and script host answers. */
  readonly toolCalls: number;
  /** The value of a result that submits the run's output (`submit_output`'s),
   *  whether the response or one of its scripts issued the call, or of a
   *  script run's handed-down call. */
  readonly structured: { readonly value: Schema.Json } | null;
  /** The result a script run's handed-down call finished with: no model
   *  answers it, so its turn ends there, and an error fails it. */
  readonly handedDown: ToolResultPayload['result'] | null;
  /** The final-tool nudge: the turn it was appended in, so a turn is asked
   *  once, and whether the response it forces is still `owed`. A nudge of
   *  an earlier turn forces nothing. */
  readonly finalTool: {
    readonly turn: number;
    readonly owed: boolean;
  } | null;
  /** The replacements the agent asked for with its `context` tool, each
   *  waiting for the next request boundary, where its `context.edit`
   *  (cause `edit`) takes it off: highest range first, so none applied
   *  shifts the indices of one still waiting. */
  readonly contextEdits: readonly ContextReplace[];
  /** Each call a response issued, and each call a script of it issued, by
   *  {@link callKey}: its tool and card (none for a script's host
   *  function), and the response that issued it (a script's call: its
   *  script's) with that row's commit and seq. */
  readonly calls: Readonly<
    Record<
      string,
      Pick<DispatchFacts | ScriptCallPayload, 'toolName' | 'logId'> &
        Pick<SessionRow, 'commit' | 'seq'> & { readonly responseId: string }
    >
  >;
};

/** A run's facts before any row. */
export const NO_FACTS: RunFacts = Object.freeze({
  answer: '',
  input: Object.freeze({}),
  edited: Object.freeze([]),
  toolCalls: 0,
  structured: null,
  handedDown: null,
  finalTool: null,
  contextEdits: Object.freeze([]),
  calls: Object.freeze<RunFacts['calls']>(byId([])),
});

/** `input` with what a row recorded: each field it names replaces the
 *  last. */
export function withInput(
  input: RunInput,
  recorded: RunInput | undefined,
): RunInput {
  if (recorded === undefined) return input;
  const { system, activated } = recorded;
  return {
    ...input,
    ...(system !== undefined && { system }),
    ...(activated !== undefined && { activated }),
  };
}

/** The facts one `tool.result` of `pending` changes: the files it read and
 *  edited, whether it ran, the context replacement it asked for (kept in
 *  range order, highest first), and, as the run's output, its value or
 *  result: a submitted result's value, or a script run's handed-down call's,
 *  the one call of a response no model produced. */
export function resultFacts(
  facts: RunFacts,
  p: ToolResultPayload,
  pending: PendingResponse,
): Partial<RunFacts> {
  const ran = p.skipped !== true;
  const executed = p.result.status === 'executed' ? p.result : null;
  const edits = (executed?.edits ?? []).map(({ path }) => path);
  const fresh = (paths: readonly string[], known: readonly string[]) =>
    [...new Set(paths)].filter((path) => path !== '' && !known.includes(path));
  const edited = fresh(edits, facts.edited);
  const handedDown =
    pending.assistant.origin === null &&
    pending.calls.some((call) => call.callId === p.callId);
  const value = executed?.value;
  const output = handedDown || executed?.submitsOutput === true;
  return {
    edited: edited.length === 0 ? facts.edited : [...facts.edited, ...edited],
    toolCalls: facts.toolCalls + (ran ? 1 : 0),
    ...(executed?.contextEdit !== undefined && {
      contextEdits: [...facts.contextEdits, executed.contextEdit].toSorted(
        (a, b) => b.from - a.from,
      ),
    }),
    structured: output && value !== undefined ? { value } : facts.structured,
    ...(handedDown && { handedDown: p.result }),
  };
}

/** A replacement the agent asked for (`ContextReplaceSchema`). */
type ContextReplace = typeof ContextReplaceSchema.Type;

/** Input that asks the run to do something: a message from its user or
 *  from any run. A run's report at its end, a host notice and a run's own
 *  note to itself only inform it. */
export const isInstruction = (
  content: FollowUpContent,
): content is FollowUpMessage =>
  'text' in content &&
  (content.from.kind === 'user' || content.from.kind === 'run');

/** The row that consumes one follow-up, committed beside the rows that took
 *  it; its writer states why (`disposition`). */
export const consumedRow = (
  runId: RunId,
  followUpId: string,
  disposition: FollowUpDisposition,
): Extract<RunInputDraft, { readonly type: 'followup.consumed' }> => ({
  type: 'followup.consumed',
  aggregateId: runId,
  followUpId,
  disposition,
});

/** Whether `row` bounds a lifecycle of run `runId`: its `run.activate`
 *  starts one, its `run.end` ends it. The pair a lifecycle's rows lie
 *  between is its latest `run.activate` and the `run.end` after it. */
export const boundsLifecycle = (
  row: Pick<SessionRow, 'aggregateId' | 'type'>,
  runId: RunId,
): boolean =>
  row.aggregateId === runId &&
  (row.type === 'run.activate' || row.type === 'run.end');

/** What a run is registered with: the facts its `run.start` carries. */
export interface RegisterRunOptions {
  /** The parent edge `run.start` records: the launching run, and its call
   *  that launched this one (null: no call did). The database stamps the
   *  parent's `uid`. */
  readonly parent?: Omit<RunParent, 'uid'>;
  /** The run's identity, the durable authority: a process run's launch
   *  declares it, and `executeAgent` reads a run it drives from its config. */
  readonly identity: RunIdentity;
  /** Whether a message reaches the run (a child's is its resume): the
   *  run's runtime decides it (`executeAgent`, a process child's launch, a
   *  fork), so a launch site's registration leaves it out. */
  readonly takesFollowUps: boolean;
  /** The run's `run.description`, durable at birth: a child's
   *  task label; a root's summary comes later as a second row. */
  readonly description?: string;
  readonly provenance?: RunProvenance; // a fork's source and cut
  readonly grants?: ApprovalGrants; // the grants it starts with
  /** The spend cap its launch named (`run.start.maxCostUsd`). */
  readonly maxCostUsd?: number | null;
  /** A fork's history, which its opening commits in place of a prompt
   *  (`forkSeed`): the run is born on it, not resumed onto it, bound as its
   *  source was at the cut (`binding`: what its `run.config` row records). */
  readonly seed?: {
    readonly rows: readonly RunHistoryDraft[];
    readonly binding: RunBinding | null;
  };
}

/** The parent edge of a child `call` launches: the calling run, and the
 *  call and its card, which await the child or send it to the background. */
export const childOf = (
  call: {
    readonly run: { readonly runId: RunId };
    readonly callId: string;
    readonly logId: string;
  },
  awaited: boolean,
): NonNullable<RegisterRunOptions['parent']> => ({
  id: call.run.runId,
  call: { callId: call.callId, card: call.logId, awaited },
});

/** The row that titles `runId`: the model's summary, a child's label, or
 *  the user's rename, each cut to the length a run list shows. */
export const descriptionRow = (
  runId: RunId,
  description: string,
  by: 'model' | 'user',
): Extract<SessionRowDraft, { type: 'run.description' }> => ({
  type: 'run.description',
  aggregateId: runId,
  description: truncateWithEllipsis(description, 80),
  by,
});
