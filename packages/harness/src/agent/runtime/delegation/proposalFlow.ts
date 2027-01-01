/**
 * Proposal/approval handshake and agent/model resolution for delegation tools.
 *
 * A delegation starts unasked. Only a hook that asks puts the proposal to a
 * person.
 */

// Third-party imports
import { Context, type Deferred, Effect, Exit, Struct } from 'effect';

// Local imports
import type { RunToolCall } from '@agent/runtime/RunCall';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { recordedDecision, requestApproval } from '@agent/runtime/requests';
import {
  programOf,
  type AgentConfig,
  type AgentProposalRequest,
  type RequestDecision,
} from '@shared/schemas';
import { declineResult } from '@tools/core/declineCopy';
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
 * configuration: what the child launches on, with the edits a person made,
 * or the declined call's result.
 *
 * A delegation is approved unless a hook asked a person. `ask` presents that
 * question in place of this call's own request: the calls of one script share
 * one (`subagent`), whose approval is the script's, not one call's, so it
 * changes no child.
 */
export const decideDelegation = Effect.fn('decideDelegation')(function* (
  parent: RunToolCall,
  name: string,
  config: AgentConfig,
  ask?: (
    proposal: AgentProposalRequest,
  ) => Effect.Effect<RequestDecision, never, SessionServices>,
) {
  if (parent.hookAsks !== true) return config;
  const proposal = proposalOf(name, config);
  const result =
    ask !== undefined
      ? yield* recordedDecision({ kind: 'proposal' }, yield* ask(proposal))
      : yield* requestApproval(parent, { kind: 'proposal', data: proposal });
  if (result.action !== 'approve')
    return declineResult(`Delegation to '${name}'`, result, {
      rejected: `User rejected delegation to '${name}'`,
      note: `Your delegation was: ${summarizeProposal(proposal)}`,
    });

  const edit = ask === undefined ? result.edit : undefined;
  if (edit === undefined) return config;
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
        config: parent.env.roots.config,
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
    ...config,
    model,
    // What the person changed in the launch form besides the model.
    instruction: edit.instruction ?? config.instruction,
    inputFiles: edit.inputFiles ?? config.inputFiles,
    contextFiles: edit.contextFiles ?? config.contextFiles,
    mediaFiles: edit.mediaFiles ?? config.mediaFiles,
  };
});
