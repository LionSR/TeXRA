// Renders one pending request with the modal its kind takes. The chat's
// approval queue and the attached-task view (`/tasks`) both use it, each
// with its own way of landing the decision.

import { absurd } from 'effect';
import { AgentProposal } from './AgentProposal';
import { BashRequest } from './BashRequest';
import type { RequestCardProps } from './ConfirmCard';
import { ToolEditRequest } from './ToolEditRequest';
import { PlanRequest } from './PlanRequest';
import { PluginTrustRequest } from './PluginTrustRequest';
import { RetryRequest } from './RetryRequest';
import { UserQuestion } from './UserQuestion';
import type { TuiRequest } from '../state/approvalQueue';

export function ApprovalModal(
  props: RequestCardProps<TuiRequest>,
): React.JSX.Element {
  const { payload, ...card } = props;
  switch (payload.kind) {
    case 'bash':
      return <BashRequest {...card} payload={payload.data} />;
    case 'toolEdit':
      return <ToolEditRequest {...card} payload={payload} />;
    case 'planApproval':
      return <PlanRequest {...card} payload={payload.data} />;
    case 'proposal':
      return <AgentProposal {...card} payload={payload.data} />;
    case 'retry':
      return <RetryRequest {...card} payload={payload} />;
    case 'pluginTrust':
      return <PluginTrustRequest {...card} payload={payload.data} />;
    case 'userQuestion':
      return <UserQuestion {...card} payload={payload.data} />;
  }
  return absurd(payload);
}
