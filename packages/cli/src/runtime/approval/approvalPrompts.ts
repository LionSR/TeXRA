import { Effect } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  type RequestDecision,
  type RequestPayload,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import {
  declineDecision,
  REQUEST_ACTIONS,
} from '@texra/shared/session/surfaceDecision';
import {
  REJECTION_NOTE_PROMPT,
  requestPrimaryLabel,
} from '@ui/copy/requestCards';

import { CliInvocation } from '../platform/cliContext';
import {
  askCliQuestion,
  CliPromptFailed,
  writeTextStderr,
} from '../platform/logSinks';
import { visibleControlText } from '../terminal/terminalText';

const CHANNEL = 'cli.approval';

/** Called as a prompt opens, before anything is written for it; what it
 *  returns is called once the prompt is answered. The headless renderer
 *  holds its live status line off the terminal in between. */
export type PromptHold = () => (() => void) | undefined;

/**
 * Run `ask` as the one prompt open under `hold`: the hold is taken first
 * and released however `ask` ends. It prepares the terminal, so it can
 * throw; `Effect.try` puts that in the failure channel, where the caller's
 * `Effect.catch` handles it, instead of a defect that would abort the tool
 * and the session.
 */
export const whilePrompting = <A, E, R>(
  hold: PromptHold,
  ask: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | CliPromptFailed, R> =>
  Effect.acquireUseRelease(
    Effect.try({ try: hold, catch: CliPromptFailed.from }),
    () => ask,
    (release) => Effect.sync(() => release?.()),
  );

export interface CliApprovalContent {
  readonly summary: string;
  /** Complete content behind a bounded summary, shown only on request. */
  readonly details?: () => string;
}

interface CliPromptRequest {
  readonly summary: string;
  readonly prompt: string;
}

// The summary holds text a model or a plugin wrote (a command, a question,
// a diff), and readline writes its prompt as given: a control sequence in
// it could erase the line a person is asked to approve, so each is written
// out.
const askCliApprovalQuestion = (request: CliPromptRequest) =>
  askCliQuestion(
    request.summary
      ? `${visibleControlText(request.summary)}\n${request.prompt}`
      : request.prompt,
  );

/** The kinds a yes or a no answers: each has a `y` in `REQUEST_ACTIONS`. */
type PromptKind = Exclude<RequestPayload['kind'], 'userQuestion'>;

/** What a typed answer says: yes, a no with the note typed after it, a
 *  bare no, or nothing (Enter), which declines without a note. */
function parseApprovalAnswer(
  answer: string,
): 'yes' | 'no' | 'empty' | { readonly note: string } {
  const trimmed = answer.trim();
  const normalized = trimmed.toLowerCase();
  if (normalized === 'y' || normalized === 'yes') return 'yes';
  if (normalized === '') return 'empty';

  const declineMatch = /^(?:n|no)(?:\s+(.+))?$/i.exec(trimmed);
  if (declineMatch === null) return { note: trimmed };
  const note = declineMatch[1]?.trim();
  return note ? { note } : 'no';
}

function isViewDetailsAnswer(answer: string): boolean {
  return /^v(?:iew)?$/i.test(answer.trim());
}

/**
 * Run a CLI prompt on the invocation's serial prompt lane. Exposed so the
 * user-question handler can interleave its own per-question prompts with
 * approval prompts without overlapping reads from a single stdin.
 */
export const queueCliApprovalQuestion = (request: CliPromptRequest) =>
  CliInvocation.use(({ onPromptLane }) =>
    onPromptLane(askCliApprovalQuestion(request)),
  );

/** Ask about one `kind` request, in its primary action's word (`Approve?`,
 *  `Retry?`), as every host's card names it. A yes and a no send what the
 *  kind's `y` and `n` send on every surface (`REQUEST_ACTIONS`); a kind whose
 *  decline is a rejection takes a note for the agent. */
export const askApproval = Effect.fn('approvalPrompts.askApproval')(function* (
  kind: PromptKind,
  content: CliApprovalContent,
  hold: PromptHold,
) {
  const { onPromptLane } = yield* CliInvocation;
  const takesNote = REQUEST_ACTIONS[kind].n === 'reject';
  return yield* onPromptLane(
    Effect.gen(function* () {
      const answers = [
        'y/N',
        ...(content.details ? ['v view full'] : []),
        ...(takesNote ? ['n <feedback>'] : []),
      ];
      const prompt = `${requestPrimaryLabel(kind)}? [${
        answers.length > 1
          ? `${answers.slice(0, -1).join(', ')}, or ${answers.at(-1)}`
          : answers[0]
      }] `;
      const answer = yield* whilePrompting(
        hold,
        askCliApprovalQuestion({ summary: content.summary, prompt }),
      ).pipe(
        Effect.repeat({
          while: (answer) => {
            const details = content.details;
            if (details == null || !isViewDetailsAnswer(answer)) return false;
            // A rendering error closes the request through the prompt's
            // failure handler.
            return Effect.try({
              try: () => writeTextStderr(visibleControlText(details())),
              catch: CliPromptFailed.from,
            }).pipe(Effect.as(true));
          },
        }),
      );

      const parsed = parseApprovalAnswer(answer);
      const approved: RequestDecision = REQUEST_ACTIONS[kind].y;
      if (parsed === 'yes') return approved;
      if (parsed === 'empty' || (parsed === 'no' && !takesNote))
        return declineDecision(kind);
      if (parsed !== 'no') return declineDecision(kind, parsed.note);
      const note = (yield* whilePrompting(
        hold,
        askCliApprovalQuestion({
          summary: '',
          prompt: `${REJECTION_NOTE_PROMPT} (optional, Enter to skip) `,
        }),
      )).trim();
      return declineDecision(kind, note || undefined);
    }),
  ).pipe(
    Effect.catch((error) => {
      // A prompt that never reached a person closes the request rather
      // than speaking for one: the cause says so.
      const failed: RequestDecision = {
        action: 'cancel',
        cause: `CLI approval prompt failed: ${toErrorMessage(error)}`,
      };
      return Effect.logWarning(
        `The CLI approval prompt failed: ${toErrorMessage(error)}`,
      ).pipe(withLogChannel(CHANNEL), Effect.as(failed));
    }),
  );
});
