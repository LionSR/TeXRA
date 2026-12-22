import { Box, Text, useStderr, useWindowSize } from 'ink';
import { Effect, Exit, Stream } from 'effect';
import { useCallback, useEffect, useState } from 'react';

import type { KeyPlanRoute } from '@texra-ai/llm';
import {
  runViewOf,
  isEmptyUsage,
  joinFacts,
  toErrorMessage,
  turnStartedAt,
} from '@texra-ai/worldline/schemas';
import { COLOR_BADGE_TEXT } from '@cli/tui/ui/colors';
import { KeyHints } from '@cli/tui/ui/KeyHints';
import { useLiveNowMs } from '@cli/tui/useLiveNowMs';
import { currentUsageWindows } from '@ui/copy/subscriptionUsage';
import { subscriptionUsage } from '@texra/controllers/modelAccess/subscriptionUsage/subscriptionUsage';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import { loadModelOptions } from '@texra/model/modelOptions';
import { runCodingAgent } from '@texra/tools/agentCli/externalAgents';
import { TASK_OPEN_ELSEWHERE } from '@ui/copy/nestedRuns';
import { modelChipFacts } from '@texra/shared/model/modelPicker';

import {
  serviceOutage,
  transientNotice as transientNoticeSignal,
  selectedRunId as selectedRunIdSignal,
  sessionMeta as sessionMetaSignal,
  childListFocused as childListFocusedSignal,
  childListHighlight,
  sessionListAvailable,
} from '../state/cliState';
import { canStopChild, resumableRunId, listing } from '../state/sessionView';
import { scriptAvailable, transcriptAvailable } from '../state/transcript';
import {
  canStopRootRun as canStopRootRunSignal,
  runLabelOf,
  visitedRun,
} from '../state/sessionRunState';
import { attentionRequests as attentionRequestsSignal } from '../state/approvalQueue';
import { modelConnectionNeeded as modelConnectionNeededSignal } from '../modelConnection';
import { useSignal } from '../state/useSignal';
import { buildStatusBarDisplay } from './statusBarDisplay';
import {
  modelPickerChanges,
  type ProcessServices,
  subscribeModelAccessChanges,
} from '@texra-ai/worldline/host';
import type { ScopeRunner } from '../../scopeRunner';
import { useChatProcess } from '../chatProcess';
import { useMountScope } from '../state/useMountScope';

// The picker feed supplies the initial route read and reasoning changes
// across processes. Credentials may also change outside the store.
const accessChanges = Stream.unwrap(subscribeModelAccessChanges);
const routeReads = Stream.merge(
  modelPickerChanges('reasoning'),
  Stream.merge(Stream.drop(Stream.tick('10 seconds'), 1), accessChanges),
);
const quotaReads = Stream.merge(Stream.tick('30 seconds'), accessChanges);

interface StatusBarProps {
  /** True when the focused stream has a composer for slash commands and text. */
  readonly chatInputAvailable: boolean;
  readonly foregroundInputActive: boolean;
}

/**
 * The latest exit of `read(key)`. Each notification starts a fresh read
 * and interrupts the one in flight. A new key or unmount interrupts the
 * subscription. Consecutive failures are reported once. An undefined
 * key reads nothing.
 */
function useFollowedRead<K extends string, A, E>(
  mount: ScopeRunner,
  key: K | undefined,
  read: (key: K) => Effect.Effect<A, E, ProcessServices>,
  changes: Stream.Stream<void, never, ProcessServices>,
): Exit.Exit<A, E> | undefined {
  const [latest, setLatest] = useState<{
    readonly key: K;
    readonly exit: Exit.Exit<A, E>;
  }>();
  useEffect(() => {
    if (key === undefined) return;
    const reads = mount.fork(
      changes.pipe(
        Stream.switchMap(() => Stream.fromEffect(Effect.exit(read(key)))),
        Stream.changesWith((a, b) => Exit.isFailure(a) && Exit.isFailure(b)),
        Stream.runForEach((exit) =>
          Effect.sync(() => setLatest({ key, exit })),
        ),
      ),
    );
    return () => reads.interruptUnsafe();
  }, [changes, key, read, mount]);
  return latest !== undefined && latest.key === key ? latest.exit : undefined;
}

export function StatusBar(props: StatusBarProps): React.JSX.Element {
  const { roots } = useChatProcess();
  const mount = useMountScope();
  const { write: writeStderr } = useStderr();
  const activeRunId = useSignal(selectedRunIdSignal);
  const view = useSignal(listing);
  const sessionMeta = useSignal(sessionMetaSignal);
  const transientNotice = useSignal(transientNoticeSignal);
  const outage = useSignal(serviceOutage);
  const modelConnectionNeeded = useSignal(modelConnectionNeededSignal);
  const childListFocused = useSignal(childListFocusedSignal);
  const highlightedChild = runViewOf(view, useSignal(childListHighlight));
  const childNavigationAvailable = useSignal(sessionListAvailable);
  const { columns } = useWindowSize();
  // The Ctrl-C stop/exit hint derives from a signal, never from impure
  // session closures: memoized renders cache a closure's result on the
  // closure's identity, which froze the hint at its boot-time value for the
  // whole run.
  const canStop = useSignal(canStopRootRunSignal);
  const displayRun = runViewOf(view, activeRunId);
  const visited = useSignal(visitedRun);
  // The run's cumulative usage: the same figure the subagent rows and the
  // exit summary present.
  const displayUsage =
    displayRun && !isEmptyUsage(displayRun.usage)
      ? displayRun.usage
      : undefined;
  // Use root-session access facts only before any stream exists.
  const accessModel = displayRun?.model ?? sessionMeta.model;
  const agent = displayRun
    ? runCodingAgent(displayRun.identity)
    : sessionMeta.externalAgent;

  // The host's row for the selected stream's model: which subscription, if
  // any, would serve its next request, and the name and reasoning levels the
  // status bar chip reads. The completed usage snapshot supersedes the
  // prospective route in display. A probe failure is reported once per run
  // of failures.
  const readRoute = useCallback(
    (model: string) =>
      loadModelOptions(roots, [model]).pipe(Effect.map(([option]) => option)),
    [roots],
  );
  const routeRead = useFollowedRead(
    mount,
    agent ? undefined : accessModel,
    readRoute,
    routeReads,
  );
  useEffect(() => {
    if (routeRead === undefined || Exit.isSuccess(routeRead)) return;
    writeStderr(
      `[warn] [cli.tui] subscription route probe failed for ${accessModel}: ${toErrorMessage(routeRead.cause)}\n`,
    );
  }, [routeRead, accessModel, writeStderr]);
  const probed =
    routeRead !== undefined && Exit.isSuccess(routeRead)
      ? routeRead.value
      : undefined;
  const prospectiveRoute = probed?.usageRoute;
  // A chat with no model connected names none.
  const connecting = modelConnectionNeeded && !agent;
  const chip =
    accessModel && !connecting
      ? modelChipFacts(accessModel, probed)
      : undefined;
  const modelChip = chip && {
    label: joinFacts([agent, chip.label, chip.effort, chip.mode]),
    compact: chip.effort ?? chip.label,
  };
  const modelAccess = displayUsage?.usageRoute ?? prospectiveRoute;

  // `subscriptionUsage` always succeeds (see its module): a failed request
  // is the usage record's `unknown`, not an error, and a plan with no key
  // has no record.
  // The plan whose quota is shown: the route of completed usage, else the
  // one the next request would take, when it bills a coding plan.
  const quotaPlan = codingPlanForUsageRoute(modelAccess)?.usageRoute;
  const readQuota = useCallback(
    (plan: KeyPlanRoute) => subscriptionUsage(roots, plan),
    [roots],
  );
  const quotaRead = useFollowedRead(mount, quotaPlan, readQuota, quotaReads);
  const runStartedAt = displayRun
    ? (turnStartedAt(displayRun) ?? undefined)
    : undefined;
  const now = useLiveNowMs(runStartedAt !== undefined, runStartedAt);
  const quota =
    quotaRead !== undefined && Exit.isSuccess(quotaRead)
      ? quotaRead.value
      : undefined;
  const subscriptionQuota =
    quota === undefined || 'unknown' in quota
      ? quota
      : { ...quota, windows: currentUsageWindows(quota, now) };

  // Every request awaiting the user: the session view's pending approvals, the
  // same list the modal and the title read.
  const attention = useSignal(attentionRequestsSignal);

  const display = buildStatusBarDisplay(displayRun, view, {
    now,
    // Until a model is connected, the notice slot keeps saying how to connect
    // one; a real notice still wins while it shows.
    transientNotice:
      transientNotice ??
      (outage !== null
        ? { kind: 'message', text: 'Offline' }
        : connecting
          ? {
              kind: 'message',
              text: joinFacts(['No model connected', '/login']),
            }
          : undefined),
    approvalKinds: attention.map((request) => request.payload.kind),
    modelChip,
    modelAccess:
      modelAccess === undefined &&
      routeRead !== undefined &&
      Exit.isFailure(routeRead)
        ? 'probeFailed'
        : modelAccess,
    subscriptionQuota,
    width: columns,
    canStop,
    visiting:
      visited &&
      joinFacts([
        runLabelOf(visited),
        visited.controlledElsewhere && `view only, ${TASK_OPEN_ELSEWHERE}`,
      ]),
    foregroundInputActive: props.foregroundInputActive,
    childList: {
      focused: childListFocused,
      selectionKillable: canStopChild(highlightedChild),
      selectionResumable: resumableRunId(highlightedChild) !== undefined,
    },
    shortcuts: {
      chatInputAvailable: props.chatInputAvailable,
      childNavigationAvailable,
      scriptAvailable: useSignal(scriptAvailable),
      transcriptAvailable: useSignal(transcriptAvailable),
    },
  });

  return (
    <Box flexDirection="column">
      {/* height+overflow clamp: if the fitting sweep ever misses, clip the
          row instead of letting Text soft-wrap the status area to 3 rows and
          break the pinned 2-row chrome budget (scrollback churn, no alt
          screen to hide it). */}
      <Box paddingX={1} height={1} overflow="hidden">
        <Box gap={1}>
          {display.left.map((segment, index) =>
            segment.badgeColor ? (
              <Text
                key={`${segment.text}-${index}`}
                backgroundColor={segment.badgeColor}
              >
                {' '}
                <Text color={COLOR_BADGE_TEXT}>
                  {segment.text.toUpperCase()}
                </Text>{' '}
              </Text>
            ) : (
              <Text
                key={`${segment.text}-${index}`}
                color={segment.color}
                dimColor={segment.dim === true}
              >
                {segment.text}
              </Text>
            ),
          )}
        </Box>
      </Box>
      <Box paddingX={1}>
        {typeof display.bindings === 'string' ? (
          <Text dimColor wrap="truncate-end">
            {display.bindings}
          </Text>
        ) : (
          <KeyHints hints={display.bindings} />
        )}
      </Box>
    </Box>
  );
}
