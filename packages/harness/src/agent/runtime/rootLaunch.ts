import { Effect } from 'effect';

import { Inbox } from '@agent/followUp/Inbox';
import {
  SessionRoots,
  type StorageFs,
  type WorkspaceFs,
} from '@platform/rootedFs';
import {
  APPROVAL_BYPASS_KINDS,
  NO_APPROVAL_GRANTS,
  type ApprovalPolicyLimit,
} from '@shared/approvalBypassKind';
import type { AgentConfig, CommitOrdinal, RunId } from '@shared/schemas';
import type { StartOptionsSchema } from '@shared/session/runtimeRequest';
import {
  type Approvals,
  SessionViewAccess,
  type RunHistory,
  type SessionLog,
} from '@shared/session/runHistory';
import { humanGrant, inheritedGrants } from './runGrants';
import { prepareAgentDefinition } from './AgentLaunchContext';
import {
  type AgentOpeningError,
  executeAgent,
  type ExecuteAgentOptions,
} from './executeAgent';
import { servableHelperModel } from './helperModelName';
import { externalAgentRun } from './processRun';
import { type LaunchRejection, RunRegistry } from './runRegistry';
import type { SecretsFailed } from '@texra-ai/llm';
import type { LogWriteError } from '@shared/session/sessionLog';
import type { Interactions } from './HostInteractions';
import type { ProjectTools } from './loop/step';
import type { SessionRequests } from './requests';
import type { HistoryQuery } from './historyQuery/HistoryQuery';

/**
 * A session's own services: each owner its layer built (`sessionOwners.ts`),
 * which its runs, its requests and the SDK's reads of it take from context.
 */
export type SessionServices =
  | RunRegistry
  | SessionLog
  | SessionViewAccess
  | Approvals
  | RunHistory
  | HistoryQuery
  | Inbox
  | Interactions
  | SessionRequests
  | ProjectTools
  | SessionRoots
  | WorkspaceFs
  | StorageFs;

/** A root launch as `session.start` hands it over: the configuration it
 *  resolved, the run id it minted, the start's options in its own words
 *  (`StartOptionsSchema`), and the run's own tools. */
type RootLaunch = typeof StartOptionsSchema.Type &
  Pick<ExecuteAgentOptions, 'tools'> & {
    readonly config: AgentConfig;
    readonly runId: RunId;
  };

/**
 * START HERE: a root launch, what `session.start` runs. It forks the run
 * under its id on the session (`RunRegistry.start`), whose fiber resolves
 * the model and the definition and opens the run (`executeAgent`); it
 * answers the commit of that opening. A launch that fails before the run
 * exists fails this with no run behind it; a run that opened never fails
 * this: its end, failed or not, is its `run.end` row's.
 *
 * A run with a parent, or one that is resumed rather than registered here
 * (a child's strategy, `resumeRun`), runs the lower-level `executeAgent`
 * through `RunRegistry.start` instead.
 */
export const rootRun = Effect.fn('rootRun')(function* (
  launch: RootLaunch,
): Effect.fn.Return<
  CommitOrdinal,
  SecretsFailed | AgentOpeningError | LogWriteError | LaunchRejection,
  SessionServices
> {
  const runs = yield* RunRegistry;
  const { runId, continues, approval } = launch;
  // A chat round takes the human grants of the round it continues, never
  // its launch limit: the round asks with the chat's policy now. A launch
  // whose delegated work starts approved grants every bypass over them.
  const inherited =
    continues !== undefined && continues !== runId
      ? inheritedGrants((yield* SessionViewAccess).current(), continues)
      : NO_APPROVAL_GRANTS;
  const autoApprove = approval === 'autoApprove';
  const { limit: _previous, ...grants } = autoApprove
    ? humanGrant(APPROVAL_BYPASS_KINDS, true)(inherited)
    : inherited;
  // A policy the launch narrows to is the run's limit whatever the
  // project's is now, so widening the project's policy later never widens
  // this run.
  const limit: ApprovalPolicyLimit | undefined = autoApprove
    ? undefined
    : approval;
  const registration = {
    grants: limit === undefined ? grants : { ...grants, limit },
    description: launch.title,
    maxCostUsd: launch.maxCostUsd,
  };
  // A task an external agent answers: no model of this process binds, and
  // its instruction titles it unless the launch did.
  const { externalAgent } = launch;
  if (externalAgent !== undefined) {
    const { config } = launch;
    const opened = yield* runs.start(
      runId,
      externalAgentRun(
        runId,
        Effect.succeed({
          kind: 'fresh',
          agent: externalAgent,
          config,
          registration: {
            ...registration,
            description: launch.title ?? config.instruction,
          },
        }),
      ),
    );
    return opened.activation;
  }
  // The model (the helper model swap reads the enabled-model list and the
  // routing switches from this session's setting slots), the agent and its
  // tools resolve in the opening, each refused before any run is registered.
  const opened = yield* runs.start(
    runId,
    executeAgent(
      runId,
      Effect.gen(function* () {
        const config = launch.helperModel
          ? {
              ...launch.config,
              model:
                (yield* servableHelperModel(
                  yield* SessionRoots,
                  launch.config.model,
                )) ?? launch.config.model,
            }
          : launch.config;
        const definition = yield* prepareAgentDefinition(config);
        return {
          definition,
          options: {
            stopAfterCycle: launch.interactive !== true,
            tools: launch.tools,
            entry: { kind: 'fresh', registration },
          },
        };
      }),
    ),
  );
  return opened.activation;
});
