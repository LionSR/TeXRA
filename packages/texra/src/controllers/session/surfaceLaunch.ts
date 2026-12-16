import { Effect } from 'effect';

import { type AgentConfig, Rejected } from '@texra-ai/worldline/schemas';
import { entryAgent } from '@texra/agent/entryAgent';
import { EXTERNAL_AGENT_MODELS } from '@texra/tools/agentCli/externalAgents';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import { chatOf, type LaunchPatchSchema } from '@texra/shared/session/surface';

type LaunchRequest = Extract<HostCommand, { kind: 'launch' }>;

/** Both GUI hosts launch the selections carried by the requesting surface:
 *  a conversation with the entry agent, or with the run Run again… opened
 *  the form on. Its media are paths, a pasted image's the one its save
 *  answered. */
export const prepareSurfaceLaunch = Effect.fn('prepareSurfaceLaunch')(
  function* ({
    launch,
  }: LaunchRequest): Effect.fn.Return<AgentConfig, Rejected> {
    // A coding agent supplies its own prompt, tools and model access.
    const agentModel = Object.hasOwn(EXTERNAL_AGENT_MODELS, launch.agent)
      ? EXTERNAL_AGENT_MODELS[launch.agent]
      : undefined;
    if (launch.agent !== '' && agentModel === undefined)
      return yield* new Rejected({
        reason: `No agent named "${launch.agent}" is installed.`,
      });
    // The form sends an empty model while nothing is selected; say so in
    // the form's words rather than as a schema issue.
    if (agentModel === undefined && !launch.model)
      return yield* new Rejected({ reason: 'Choose a model first.' });
    return yield* decodeLaunchConfig({
      ...(agentModel === undefined
        ? (launch.chat ?? entryAgent())
        : { label: launch.agent, system: '', tools: [] }),
      model:
        agentModel === undefined
          ? launch.model
          : (launch.agentModels[launch.agent] ?? agentModel),
      instruction: launch.instruction.trim(),
      ...(launch.skills.length > 0 && { skills: launch.skills }),
      workingDirectory: launch.workingDirectory.trim() || undefined,
      // The form starts chats only; it shows its file lists only while open
      // on a program's proposal, so a launch carries none of them.
      inputFiles: [],
      contextFiles: [],
      mediaFiles: [...launch.mediaFiles],
    });
  },
);

/**
 * The launcher's selections that would launch `config` again, the reverse
 * of {@link prepareSurfaceLaunch}: Run again… opens the form on them. A
 * run records its own system text and tools, so the form starts the same
 * conversation whoever wrote it.
 */
export function launchFormOf(
  config: AgentConfig,
): typeof LaunchPatchSchema.Type {
  return {
    // Effort and mode included: the model menu offers it as itself.
    model: config.model,
    // Only a run of TeXRA's own agent offers Run again….
    agent: '',
    instruction: config.instruction,
    skills: [...(config.skills ?? [])],
    workingDirectory: config.workingDirectory ?? '',
    mediaFiles: [...config.mediaFiles],
    chat: chatOf(config),
  };
}
