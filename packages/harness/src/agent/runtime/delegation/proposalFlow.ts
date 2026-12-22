/**
 * Proposal/approval handshake and agent/model resolution for delegation tools.
 *
 * A delegation starts unasked, as the child's own commands and edits still
 * ask. Only a hook that asks puts the proposal to a person.
 */

// Third-party imports
import { Context, type Deferred, Effect, Exit, Struct } from 'effect';

// Local imports
import type { RunToolCall } from '@agent/runtime/RunCall';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  operationPermission,
  recordedDecision,
  requestApproval,
} from '@agent/runtime/requests';
import {
  NO_APPROVAL_GRANTS,
  type ApprovalGrants,
} from '@shared/approvalBypassKind';
import {
  programGrants,
  programOf,
  type AgentConfig,
  type AgentProposalRequest,
  type RequestDecision,
} from '@shared/schemas';
import { Approvals } from '@shared/session/runHistory';
import { declineResult } from '@tools/approval/declineCopy';
import { errorResult } from '@tools/core/result';
import { truncateWithEllipsis } from '@utils/text/stringUtils';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { selectAvailableDelegationModel } from './delegationAvailability';

/** Build a concise summary of proposal parameters for rejection echo. */
function summarizeProposal(proposal: AgentProposalRequest): string {
  const parts = [`Agent: ${proposal.label}`, `Model: ${proposal.model}`];
  if (proposal.inputFiles[0]) {
    parts.push(`File: ${proposal.inputFiles[0]}`);
  }
  parts.push(
    `Instruction: "${truncateWithEllipsis(proposal.instruction, 120)}"`,
  );
  return parts.join(', ');
}

/** The key of the request the `subagent` calls of one script share
 *  (`ScriptScope.shared`): the `ask` {@link decideDelegation} takes. */
export const AgentRequest = Context.Service<Deferred.Deferred<RequestDecision>>(
  '@texra-ai/worldline/agent/AgentRequest',
);

/** What a person deciding on `config`'s launch as `name` reads of it. A
 *  program's arguments are shown as the proposal's options. */
const proposalOf = (
  name: string,
  config: AgentConfig,
): AgentProposalRequest => {
  const program = programOf(config);
  return {
    ...Struct.pick(config, [
      'system',
      'tools',
      'workingDirectory',
      'model',
      'instruction',
      'inputFiles',
      'contextFiles',
      'mediaFiles',
    ]),
    label: name,
    task: program !== null,
    ...(program !== null && { options: program.args }),
  };
};

/**
 * The decision every delegation takes, over the child's whole launch
 * configuration: what the child launches on, with the edits a person made
 * and the grants its `run.start` records, or the declined call's result.
 *
 * A delegation is approved unless the policy blocks it or a hook asked a
 * person. `ask` presents a hook's question in place of this call's own
 * request: the calls of one script share one (`subagent`), whose approval is
 * the script's, not one call's, so it changes no child.
 *
 * Beyond its own grants a child inherits its parent's live ones through the
 * parent edge, kind by kind, so the parent's command and edit grants reach
 * it exactly as set, and a toggle on the parent after the child started
 * reaches it too.
 */
export const decideDelegation = Effect.fn('decideDelegation')(function* (
  parent: RunToolCall,
  name: string,
  config: AgentConfig,
  ask?: (
    proposal: AgentProposalRequest,
  ) => Effect.Effect<RequestDecision, never, SessionServices>,
) {
  const { hook } = parent;
  const { runId } = parent.run;
  const approved: {
    readonly config: AgentConfig;
    readonly grants: ApprovalGrants;
  } = { config, grants: NO_APPROVAL_GRANTS };
  // The delegation of a program a plugin ships is approved unless a hook
  // asked for it; one the agent wrote for itself asks as its script would.
  if (programGrants(parent.run.config).startsApproved && hook !== 'ask')
    return approved;
  const answer = yield* operationPermission(runId, 'proposal', hook);
  // Under `yolo` alone the child inherits, so its bash and edits still gate.
  // The run's delegated-work grant approves its edits too, recorded on the
  // child because it can outlive the parent's own edit grant.
  if (answer === 'allow')
    return (yield* Approvals).bypass(runId, 'superYolo')
      ? { ...approved, grants: { own: { toolEdit: 'on' } } as const }
      : approved;
  // Starting an agent is the model's call: where the policy would ask, the
  // child starts unasked and inherits the policy, so its own commands and
  // edits still ask. Only a hook that asked puts a delegation to a person.
  if (answer === 'present' && hook !== 'ask') return approved;
  const proposal = proposalOf(name, config);
  const result =
    answer !== 'present'
      ? answer
      : ask !== undefined
        ? yield* recordedDecision({ kind: 'proposal' }, yield* ask(proposal))
        : yield* requestApproval(parent, { kind: 'proposal', data: proposal });
  if (result.action !== 'approve')
    return declineResult(`Delegation to '${name}'`, result, {
      rejected: `User rejected delegation to '${name}'`,
      note: `Your delegation was: ${summarizeProposal(proposal)}`,
    });

  const edit = ask === undefined ? result.edit : undefined;
  if (edit === undefined) return approved;
  // Route an approved model override through the same availability gate the
  // initial delegation uses (selectAvailableDelegationModel), so an unavailable
  // model fails synchronously here instead of launching and then failing
  // asynchronously. Re-selecting the proposed model needs no re-check: it was
  // already resolved when the delegation was built.
  let { model } = config;
  if (edit.model && edit.model !== model) {
    const selected = yield* Effect.exit(
      selectAvailableDelegationModel({
        requestedModel: edit.model,
        parentModel: model,
        settings: parent.env.roots,
      }),
    );
    if (Exit.isFailure(selected))
      return errorResult(
        `Cannot launch with model '${edit.model}': ${toErrorMessage(selected.cause)} Re-propose the delegation.`,
        {
          summary: `Approved model override '${edit.model}' is not available`,
        },
      );
    model = selected.value.model;
  }
  return {
    ...approved,
    config: {
      ...config,
      model,
      // What the person changed in the launch form besides the model.
      instruction: edit.instruction ?? config.instruction,
      inputFiles: edit.inputFiles ?? config.inputFiles,
      contextFiles: edit.contextFiles ?? config.contextFiles,
      mediaFiles: edit.mediaFiles ?? config.mediaFiles,
    },
  };
});
