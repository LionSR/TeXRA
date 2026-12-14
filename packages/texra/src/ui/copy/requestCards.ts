/**
 * How a pending request reads wherever someone answers it: the progress
 * view's cards, the terminal's approval cards and the headless prompts. Each
 * kind's ask (what the agent wants, in one line) and its action words come
 * from here, so one request is not worded three ways. What an answer sends
 * is `REQUEST_ACTIONS`' (`@texra/shared/session/surfaceDecision`).
 */
import { modelSelectionLabel } from '@texra/shared/model/modelPicker';
import {
  REQUEST_ACTIONS,
  type RequestDecline,
} from '@texra/shared/session/surfaceDecision';
import {
  getModelLabel,
  shortPluginId,
  type AgentProposalRequest,
  type PluginTrustRequest,
  type RequestPayload,
  type RetryRequest,
} from '@texra-ai/worldline/schemas';
import { pluginNameWithVersion } from '@ui/copy/plugins';
import { SCRIPT_REQUEST_COPY } from '@ui/copy/scriptRequest';

/** The primary answer's word, by what it sends; a kind answered from a
 *  form (a question) submits it. */
const PRIMARY_LABEL = Object.freeze({
  approve: 'Approve',
  retry: 'Retry',
} as const);

/** The decline's word, by how the kind declines. */
const DECLINE_LABEL = Object.freeze({
  reject: 'Reject',
  skip: 'Skip',
  stop: 'Stop task',
} as const satisfies Record<RequestDecline, string>);

/** The word on a `kind` request's primary action (its `y`). */
export function requestPrimaryLabel(kind: RequestPayload['kind']): string {
  const actions = REQUEST_ACTIONS[kind];
  return 'y' in actions ? PRIMARY_LABEL[actions.y.action] : 'Submit';
}

/** The word on a `kind` request's decline (its `n` and Esc). */
export function requestDeclineLabel(kind: RequestPayload['kind']): string {
  return DECLINE_LABEL[REQUEST_ACTIONS[kind].n];
}

/** What a plugin trust request names, said alike on every surface: the
 *  plugin (its name and version, after `REQUEST_ASK.pluginTrust`) and where
 *  it is (its folder and the start of the digest trusting it records). */
export const pluginTrustFacts = (
  request: Pick<PluginTrustRequest, 'plugin' | 'version' | 'path' | 'digest'>,
): { readonly plugin: string; readonly location: string } => ({
  plugin: pluginNameWithVersion(request.plugin, request.version),
  location: `${request.path} (${shortPluginId(request.digest)})`,
});

/** What a plugin trust question shows under its ask, as plain lines:
 *  the warning when the plugin carries native code, where it is, then what
 *  it declares. A surface that styles the first two apart reads
 *  `REQUEST_ASK.nativeCode` and `pluginTrustFacts` itself. */
export const pluginTrustLines = (
  request: PluginTrustRequest,
): readonly string[] => [
  ...(request.native ? [REQUEST_ASK.nativeCode] : []),
  pluginTrustFacts(request).location,
  ...request.review,
];

/** The noun each request kind goes by where a row names what waits on the
 *  user: the terminal's child list. */
export const REQUEST_NOUN = Object.freeze({
  bash: 'bash',
  toolEdit: 'edit',
  planApproval: 'plan',
  proposal: 'proposal',
  retry: 'retry',
  userQuestion: 'question',
  pluginTrust: 'plugin',
} as const satisfies Record<RequestPayload['kind'], string>);

/** What the note sent with a rejection is for: the card's note box, the
 *  terminal card's note field and the headless prompt. */
export const REJECTION_NOTE_PROMPT = 'What should the agent change?';

/** A retry's offer to run again on the user's own API key (its `k`). */
export const RETRY_OWN_KEY_LABEL = 'Retry with your own API key';

/** The label of the directory a command, a proposed agent or a new task
 *  runs in. */
export const WORKING_DIRECTORY_LABEL = 'Working directory';

/** The label of a proposed program's switched-on arguments. */
export const PROGRAM_OPTIONS_LABEL = 'Options';

/**
 * Each request's ask: the one line that says what the agent wants. A host
 * that marks up the object (a path in code, an agent in bold) puts it after
 * the words given here.
 */
export const REQUEST_ASK = Object.freeze({
  /** A host showing the directory inline adds `in <dir>`. */
  command: 'Run a command',
  /** The words before the edited file: `Edit draft.tex`. */
  edit: 'Edit',
  plan: 'Approve this plan',
  /** The words before the plugin's name; one with native code says so
   *  after it. */
  pluginTrust: 'Trust and load plugin',
  /** What a plugin's native code is, said wherever its trust is asked. */
  nativeCode:
    'Runs native code directly in TeXRA with your user permissions (unsandboxed).',
  /** The words before the proposed agent: an agent launched on a task
   *  runs it; any other is delegated one. */
  proposal: (task: boolean): string => (task ? 'Run' : 'Delegate a task to'),
  /** The words after the proposed agent: the model it would run on. */
  proposalModel: (model: string): string => `on ${modelSelectionLabel(model)}`,
  /** A request's questions, by how many it asks. */
  questions: (count: number): string =>
    count === 1 ? 'Answer a question' : `Answer ${count} questions`,
  /** A failed model call the user may retry, naming its model. */
  retry: (model: string): string =>
    `The request to ${getModelLabel(model)} failed`,
});

/** A proposal's ask as plain text: a script's request names the script,
 *  any other proposal the agent it starts and its model (`Delegate a task
 *  to drafter on GPT-5`). */
export const proposalAsk = (
  proposal: Pick<AgentProposalRequest, 'script' | 'task' | 'label' | 'model'>,
): string =>
  proposal.script
    ? SCRIPT_REQUEST_COPY.title(proposal.script)
    : `${REQUEST_ASK.proposal(proposal.task)} ${proposal.label} ${REQUEST_ASK.proposalModel(proposal.model)}`;

/** A plugin trust request's ask as plain text: `Trust and load plugin
 *  notes 1.2.0`. */
export const pluginTrustAsk = (request: PluginTrustRequest): string =>
  `${REQUEST_ASK.pluginTrust} ${pluginTrustFacts(request).plugin}`;

/** How much of a failed reply's text a retry card shows, in graphemes. */
const PARTIAL_OUTPUT_TAIL = 1024;

/**
 * A retry's failure details as every host shows them under its error: the
 * provider, the request id and the tail of what the model wrote before it
 * failed, so a person sees the progress was not lost. Null when the failure
 * carries none.
 */
export function retryFailureDetails(
  failure: RetryRequest['failure'],
): string | null {
  const model = failure.source === 'model' ? failure : undefined;
  const lines = [
    failure.provider && `provider: ${failure.provider}`,
    model?.requestId && `requestId: ${model.requestId}`,
  ].filter((line) => typeof line === 'string' && line !== '');
  const partialText = model?.partialText;
  if (partialText) {
    // Counted in grapheme clusters, so the cut never tears one. A text one
    // grapheme over the tail is shown whole: the "…" would take that slot.
    const graphemes = Array.from(
      new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
        partialText,
      ),
      (s) => s.segment,
    );
    const total = graphemes.length;
    const cut = total > PARTIAL_OUTPUT_TAIL + 1;
    lines.push(
      cut
        ? `--- Partial Output (last ${PARTIAL_OUTPUT_TAIL} of ${total} chars) ---`
        : `--- Partial Output (${total} chars) ---`,
      cut ? `…${graphemes.slice(-PARTIAL_OUTPUT_TAIL).join('')}` : partialText,
    );
  }
  return lines.length > 0 ? lines.join('\n') : null;
}
