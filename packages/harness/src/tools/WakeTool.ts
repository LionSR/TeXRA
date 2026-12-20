/**
 * The `wake` tool: a run arranges to be continued at a later time, with a
 * note it writes to itself. The note is one row on the run's own input,
 * queued as the call returns and not read before its time
 * (`FollowUpSender` `self`), so a pending wake is a queued follow-up: it
 * survives the process, is listed and cancelled as one, and is read once,
 * by the run's own reader when the time comes while a fiber here drives
 * it, or else at its next resume. Nothing starts a run for a note by
 * itself, so a run that ends after its cycle cannot set one. The harness
 * decides nothing about what the run does when it reads the note.
 */
// Node imports

// Third-party imports
import { Clock, DateTime, Effect, Option, Schema } from 'effect';

// Local imports
import { wakeNotes } from '@agent/followUp/followUpMessages';
import { Inbox } from '@agent/followUp/Inbox';
import { commandApproval } from '@agent/runtime/loop/toolGuard';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { ToolError, type RunId, PositiveIntSchema } from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { conversationOf } from '@tools/codemode/SelfTool';
import { defineTool } from '@tools/core/definition';
import { nullishWithDefault, optionalInput } from '@tools/core/inputSchema';
import {
  formatCompactDuration,
  formatLocalTime,
  previewLabel,
} from '@utils/text/stringUtils';

/** The soonest a wake may be: every wake is a model turn nobody asked for
 *  at that moment, so a run that arranges its next wake each time it wakes
 *  (by mistake, or as a repeating job) takes at most one such turn a minute
 *  for each wake it holds. */
const MIN_DELAY_SECONDS = 60;
/** The wakes one run may hold pending: what bounds the rows it queues and
 *  the turns they start, however it arranges them. */
const MAX_PENDING = 20;

const WakeInputSchema = Schema.Union([
  Schema.Struct({
    // The common call names no command, and a structured-output provider
    // sends an explicit `null` for it: only this branch takes both.
    command: nullishWithDefault(
      Schema.Literal('set'),
      'set',
      'Arrange a wake. Default command.',
    ),
    note: Schema.NonEmptyString.annotate({
      description:
        'What you will read when the time comes. Write it for a reader who remembers nothing of why it was set: what to check or do, and what to do next.',
    }),
    afterSeconds: optionalInput(
      PositiveIntSchema,
      `Delay in seconds from now (at least ${MIN_DELAY_SECONDS}). Provide either \`afterSeconds\` or \`at\`, not both.`,
    ),
    at: optionalInput(
      Schema.String.check(
        Schema.isPattern(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/,
        ),
      ),
      'ISO 8601 timestamp with UTC offset (`2030-01-31T09:00:00Z` or `2030-01-31T09:00:00+01:00`), without a bracketed time zone name. Provide either `at` or `afterSeconds`, not both.',
    ),
  }),
  Schema.Struct({
    command: Schema.Literal('list').annotate({
      description: 'Answer the pending wakes.',
    }),
  }),
  Schema.Struct({
    command: Schema.Literal('cancel').annotate({
      description: 'Drop one pending wake.',
    }),
    id: Schema.NonEmptyString.annotate({
      description: 'ID of the wake to cancel, as returned by `set` or `list`.',
    }),
  }),
]);
type WakeInput = typeof WakeInputSchema.Type;

/** What a call answers a script: the wake `set` arranged, and every wake
 *  pending after the command. */
const WakeReturnsSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  due: Schema.optionalKey(Schema.String),
  pending: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      due: Schema.String,
      note: Schema.String,
    }),
  ),
});

/** The run a call's wake continues: its conversation, as `self()` reads it
 *  (`conversationOf`). A program's script has none. */
const wokenRun = Effect.fn('wake.run')(function* (call: RunToolCall) {
  const conversation = yield* conversationOf(call);
  if (conversation === null)
    return yield* new ToolError(
      "A program's run takes no later message, so it cannot be continued later.",
    );
  return conversation.id;
});

/** Whether `runId`, the run a call's wake continues, ends after its cycle
 *  (a child, a one-shot run): no reader of it waits for a note's time, so
 *  the note would be read only when something else resumes it. */
const endsAfterCycle = Effect.fn('wake.endsAfterCycle')(function* (
  call: RunToolCall,
  runId: RunId,
) {
  if (runId === call.run.runId) return call.run.stopAfterCycle;
  const facts = yield* (yield* SessionLog).facts(runId);
  return facts?.start?.parent != null;
});

/** A command's answer: what it did, then every wake the run has pending. */
const answer = Effect.fn('wake.answer')(function* (
  runId: RunId,
  done: { readonly text?: string; readonly summary: string },
  set?: { readonly id: string; readonly due: number },
) {
  const pending = wakeNotes(
    (yield* (yield* SessionLog).inbox(runId)).followUps,
  );
  const lines =
    pending.length === 0
      ? ['No wake is pending.']
      : [
          `Pending wakes (${pending.length} of at most ${MAX_PENDING}):`,
          ...pending.map(
            ({ id, due, note }) =>
              `- ${id}, due ${formatLocalTime(due)}: ${note}`,
          ),
        ];
  return {
    status: 'executed' as const,
    output: [...(done.text === undefined ? [] : [done.text]), ...lines].join(
      '\n',
    ),
    summary: done.summary,
    value: {
      ...(set !== undefined && { id: set.id, due: formatLocalTime(set.due) }),
      pending: pending.map(({ id, due, note }) => ({
        id,
        due: formatLocalTime(due),
        note,
      })),
    },
  };
});

const runWake = Effect.fn('wake.call')(function* (
  call: RunToolCall,
  input: WakeInput,
) {
  const runId = yield* wokenRun(call);
  if (input.command === 'set') {
    if (yield* endsAfterCycle(call, runId))
      return yield* new ToolError(
        'This run ends after its current turn (a subagent, a one-shot run, or a script one of them started), so no wake can fire in it. Say in your answer what should be checked later instead.',
      );
    if ((input.afterSeconds == null) === (input.at == null))
      return yield* new ToolError('Give `afterSeconds` or `at`, and not both.');
  }
  // Only setting a wake starts another turn. A hook can still require
  // a person to approve any command, even when the run has a grant.
  if (input.command === 'set' || call.hook === 'ask') {
    const rejected = yield* commandApproval(call.runId, call.hook, {
      command: `${WAKE_TOOL_NAME} ${JSON.stringify(input)}`,
      cwd: undefined,
    });
    if (rejected !== undefined) return rejected;
  }
  const inbox = yield* Inbox;
  if (input.command === 'list')
    return yield* answer(runId, { summary: 'Listed wakes' });
  if (input.command === 'cancel') {
    const dropped = yield* inbox.cancelWake(runId, input.id);
    if (dropped === null)
      return yield* new ToolError(
        `No pending wake has the id ${input.id}. \`list\` answers the pending ones.`,
      );
    return yield* answer(runId, {
      text: `Cancelled the wake due ${formatLocalTime(dropped.due)}.`,
      summary: 'Cancelled a wake',
    });
  }
  const { note, afterSeconds, at } = input;
  // The host's clock, read once: the due time is recorded with the call's
  // result.
  const now = yield* Clock.currentTimeMillis;
  // The schema has made sure `at` names its offset. None: past the last
  // time a date holds.
  const asked = DateTime.make(at ?? now + (afterSeconds ?? 0) * 1000);
  if (Option.isNone(asked))
    return yield* new ToolError('The time asked for is not a valid date.');
  const due = DateTime.toEpochMillis(asked.value);
  if (due - now < MIN_DELAY_SECONDS * 1000)
    return yield* new ToolError(
      `A wake is at least ${MIN_DELAY_SECONDS} seconds from now. Now is ${formatLocalTime(now)}, and it was asked for ${formatLocalTime(due)}.`,
    );
  const held = wakeNotes(
    (yield* (yield* SessionLog).inbox(runId)).followUps,
  ).length;
  if (held >= MAX_PENDING)
    return yield* new ToolError(
      `This run already has ${held} wakes pending, the most it may hold. Cancel one first; \`list\` answers them.`,
    );
  const id = crypto.randomUUID();
  const sent = yield* inbox.submit(runId, {
    text: note,
    displayText: `Note to self, due ${formatLocalTime(due)}: ${previewLabel(note)}`,
    from: { kind: 'self', due },
    deliveryId: id,
  });
  if (sent.status === 'failed')
    return yield* new ToolError(`The wake was not arranged: ${sent.message}`);
  return yield* answer(
    runId,
    {
      text: `Arranged: you will be continued at ${formatLocalTime(due)} (${formatCompactDuration(due - now)} from now) with your note. Its id is ${id}.`,
      summary: `Wake arranged for ${formatLocalTime(due)}`,
    },
    { id, due },
  );
});

/** The name of the `wake` tool, which the script tool's description names
 *  to a step that offers it. */
export const WAKE_TOOL_NAME = 'wake';

/** The `wake` tool. */
export const WakeTool = defineTool({
  name: WAKE_TOOL_NAME,
  // The command and any hook request are checked together in runWake.
  requiresApproval: 'inBody',
  returns: WakeReturnsSchema,
  description: `Schedule a future turn with a note to yourself. This call returns immediately without waiting. When due, the note is delivered as input marked with its creation, due, and delivery times, and you take a turn as if receiving a message. To repeat a job, schedule the next wake during that turn.

Commands:
- \`set\` (default) requires \`note\` and either \`afterSeconds\` or \`at\` (not both), at least ${MIN_DELAY_SECONDS} seconds from now. It returns the wake's \`id\` and \`due\` time. A run can hold at most ${MAX_PENDING} pending wakes.
- \`list\` returns all pending wakes.
- \`cancel\` requires \`id\` and removes that pending wake.

Every command also returns the updated pending list in \`pending\`.

A wake fires only while this conversation stays open in a running process. A note that comes due while it is not open is delivered once, late, when the conversation is next continued; opening the project alone does not start a turn. Stopping this run cancels its pending wakes. When called from a background script, the note goes to the script's parent conversation. Subagents, one-shot runs and programs end after their turn, so the call fails there.`,
  schema: WakeInputSchema,
  execute: (input: WakeInput) => inRunSession((call) => runWake(call, input)),
});
