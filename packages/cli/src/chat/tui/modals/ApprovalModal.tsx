// Renders one pending request with the modal its kind takes. The chat's
// approval queue and the attached-task view (`/tasks`) both use it, each
// with its own way of landing the decision.

import { absurd } from 'effect';
import type { Key } from 'ink';

import { TypingAhead, useTypingAhead } from '@cli/tui/typingPause';
import { AgentProposal } from './AgentProposal';
import { BashRequest } from './BashRequest';
import type { RequestCardProps } from './ConfirmCard';
import { MessageRequest } from './MessageRequest';
import { ToolCallRequest } from './ToolCallRequest';
import { ToolEditRequest } from './ToolEditRequest';
import { PluginTrustRequest } from './PluginTrustRequest';
import { UserQuestion } from './UserQuestion';
import type { TuiRequest } from '../state/approvalQueue';

export function ApprovalModal({
  onTypedAhead,
  ...props
}: RequestCardProps<TuiRequest> & {
  /** Takes the keys typed before the user can have seen the request. */
  readonly onTypedAhead?: (input: string, key: Key) => void;
}): React.JSX.Element {
  const ahead = useTypingAhead(onTypedAhead);
  return <TypingAhead value={ahead}>{requestCard(props)}</TypingAhead>;
}

function requestCard(props: RequestCardProps<TuiRequest>): React.JSX.Element {
  const { payload, ...card } = props;
  switch (payload.kind) {
    case 'bash':
      return <BashRequest {...card} payload={payload.data} />;
    case 'message':
      return <MessageRequest {...card} payload={payload.data} />;
    case 'toolCall':
      return <ToolCallRequest {...card} payload={payload.data} />;
    case 'toolEdit':
      return <ToolEditRequest {...card} payload={payload} />;
    case 'proposal':
      return <AgentProposal {...card} payload={payload.data} />;
    case 'pluginTrust':
      return <PluginTrustRequest {...card} payload={payload.data} />;
    case 'userQuestion':
      return <UserQuestion {...card} payload={payload.data} />;
    default:
      return absurd(payload);
  }
}
