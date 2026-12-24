/**
 * How a pending request reads wherever someone answers it: the progress
 * view's cards, the terminal's approval cards and the headless prompts. Each
 * kind's ask (what the agent wants, in one line) and its action words come
 * from here, so one request is not worded three ways. What an answer sends
 * is `REQUEST_ACTIONS`' (`@texra/shared/session/surfaceDecision`).
 */
import {
  REQUEST_ACTIONS,
  type RequestDecline,
} from '@texra/shared/session/surfaceDecision';
import {
  shortPluginId,
  type AgentProposalRequest,
  type MessageRequest,
  type PluginTrustRequest,
  type RequestPayload,
  type ToolCallRequest,
  modelSelectionLabel,
  proposalOptionFlags,
} from '@texra-ai/worldline/schemas';
import {
  displayToolName,
  stringifyPayload,
} from '@texra-ai/worldline/transcript';
import { pluginNameWithVersion } from '@ui/copy/plugins';
import { CHILD_AGENT_COPY } from '@ui/copy/delegationApproval';
import {
  SCRIPT_REQUEST_COPY,
  scriptRequestCallLine,
  scriptRequestFirstAgentLine,
} from '@ui/copy/scriptRequest';

/** The decline's word, by how the kind declines. */
const DECLINE_LABEL = Object.freeze({
  reject: 'Reject',
  skip: 'Skip',
} as const satisfies Record<RequestDecline, string>);

/** The word on a `kind` request's primary action: its `y` approves, and a
 *  kind answered from a form (a question) submits it. */
export function requestPrimaryLabel(kind: RequestPayload['kind']): string {
  return 'y' in REQUEST_ACTIONS[kind] ? 'Approve' : 'Submit';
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
  message: 'message',
  toolCall: 'tool',
  toolEdit: 'edit',
  proposal: 'proposal',
  userQuestion: 'question',
  pluginTrust: 'plugin',
} as const satisfies Record<RequestPayload['kind'], string>);

/** What the note sent with a `kind` request's decline is for: the card's
 *  note box and the terminal card's note field. */
export const declineNotePrompt = (kind: RequestPayload['kind']): string =>
  REQUEST_ACTIONS[kind].n === 'skip'
    ? 'What should the agent do instead?'
    : 'What should the agent change?';

/** The label of the directory a command, a proposed agent or a new task
 *  runs in. */
export const WORKING_DIRECTORY_LABEL = 'Working directory';

/** The label of a proposed program's arguments. */
export const PROGRAM_OPTIONS_LABEL = 'Options';

/**
 * Each request's ask: the one line that says what the agent wants. A host
 * that marks up the object (a path in code, an agent in bold) puts it after
 * the words given here.
 */
export const REQUEST_ASK = Object.freeze({
  /** A host showing the directory inline adds `in <dir>`. */
  command: 'Run a command',
  /** A message within a project asks nobody. */
  message: 'Send a message to another project',
  /** What approving it covers besides the message. */
  messageAnswer: 'The answer comes back without asking again.',
  /** The words before the tool's name: `Use the tool deploy`. */
  toolCall: 'Use the tool',
  /** The words before the edited file: `Edit draft.tex`. */
  edit: 'Edit',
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
});

/** What a tool call's request shows on every surface: its ask as plain
 *  text, the tool's name in it, and its whole input as YAML. */
export const toolCallFacts = ({
  tool,
  input,
}: ToolCallRequest): {
  readonly ask: string;
  readonly name: string;
  readonly input: string;
} => {
  const name = displayToolName(tool);
  return {
    ask: `${REQUEST_ASK.toolCall} ${name}`,
    name,
    input: stringifyPayload(input).text.full,
  };
};

/** A proposal's ask as plain text: a script's request names the script,
 *  any other proposal the agent it starts and its model (`Delegate a task
 *  to drafter on GPT-5`). */
export const proposalAsk = (
  proposal: Pick<AgentProposalRequest, 'script' | 'task' | 'label' | 'model'>,
): string =>
  proposal.script
    ? SCRIPT_REQUEST_COPY.title(proposal.script)
    : `${REQUEST_ASK.proposal(proposal.task)} ${proposal.label} ${REQUEST_ASK.proposalModel(proposal.model)}`;

/** One line of a proposal's facts, with the label it stands under. */
interface ProposalLine {
  readonly label?: string;
  readonly text: string;
  /** Evidence rather than the thing approved. */
  readonly secondary?: boolean;
}

/**
 * What a proposal states between its ask and its text on a surface of plain
 * lines, its files aside (`getProposalFileGroups`): a chat child's name and
 * tools (a program's child has no system text to name), then, for a script,
 * what approving allows, the first agent and the calls it issued first, and
 * for any other the directory and the program's arguments.
 */
export function proposalLines(proposal: AgentProposalRequest): ProposalLine[] {
  const { label, model, options, script, system, tools } = proposal;
  const lines: ProposalLine[] = [];
  if (system !== '')
    lines.push(
      { text: CHILD_AGENT_COPY.heading(label, tools) },
      { text: CHILD_AGENT_COPY.summary(system) },
    );
  if (script) {
    lines.push(
      { text: SCRIPT_REQUEST_COPY.grant },
      {
        text: scriptRequestFirstAgentLine(
          label,
          modelSelectionLabel(model),
          proposal.instruction,
        ),
      },
    );
    if (script.calls.length > 0)
      lines.push(
        { text: `${SCRIPT_REQUEST_COPY.callsHeading}:`, secondary: true },
        ...script.calls.map((call) => ({
          text: `  ${scriptRequestCallLine(call)}`,
          secondary: true,
        })),
      );
    return lines;
  }
  if (proposal.workingDirectory)
    lines.push({
      label: WORKING_DIRECTORY_LABEL,
      text: proposal.workingDirectory,
    });
  const flags = proposalOptionFlags({ options });
  if (flags.length > 0)
    lines.push({ label: PROGRAM_OPTIONS_LABEL, text: flags.join(', ') });
  return lines;
}

/** The text a proposal asks someone to read in full: a chat child's system
 *  text, then the script's code or the agent's task. */
export function proposalText(proposal: AgentProposalRequest): string {
  const { script, system } = proposal;
  const body = script
    ? `${SCRIPT_REQUEST_COPY.code(script)}:\n${script.source}`
    : proposal.instruction;
  if (system === '') return body;
  const task = script ? body : `${CHILD_AGENT_COPY.instructionLabel}:\n${body}`;
  return `${CHILD_AGENT_COPY.promptLabel}:\n${system}\n\n${task}`;
}

/** Who a message request writes to: the chat's title and its project, a
 *  line each, so a long title never hides the project. */
export const messageRecipientLines = ({
  to,
  project,
}: Pick<MessageRequest, 'to' | 'project'>): readonly string[] => [
  `To “${to}”`,
  `In ${project}`,
];

/** A plugin trust request's ask as plain text: `Trust and load plugin
 *  notes 1.2.0`. */
export const pluginTrustAsk = (request: PluginTrustRequest): string =>
  `${REQUEST_ASK.pluginTrust} ${pluginTrustFacts(request).plugin}`;

/** A request's ask in one line of plain text, for a row that shows what a
 *  task waits for: the words its card leads with, or the question itself. */
export function requestAsk(payload: RequestPayload): string {
  switch (payload.kind) {
    case 'bash':
      return `${REQUEST_ASK.command}: ${payload.data.command}`;
    case 'message':
      return `${REQUEST_ASK.message}: ${payload.data.message}`;
    case 'toolCall':
      return `${toolCallFacts(payload.data).ask}: ${JSON.stringify(payload.data.input)}`;
    case 'toolEdit':
      return `${REQUEST_ASK.edit} ${payload.data.relativePath}`;
    case 'proposal':
      return proposalAsk(payload.data);
    case 'userQuestion': {
      const { questions } = payload.data;
      const [first] = questions;
      return first && questions.length === 1
        ? first.question
        : REQUEST_ASK.questions(questions.length);
    }
    case 'pluginTrust':
      return pluginTrustAsk(payload.data);
    default:
      return payload satisfies never;
  }
}
