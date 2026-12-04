import { Box, Text, useStderr, useWindowSize } from 'ink';
import { Effect, Exit, Stream, type Duration } from 'effect';
import { useCallback, useEffect, useState } from 'react';

import { type KeyPlanRoute, selectModel } from '@texra-ai/llm';
import {
  getModelLabel,
  isEmptyUsage,
  joinFacts,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { isWorking } from '@texra-ai/worldline/schemas';
import { loadingFrameAt } from '@cli/tui/ui/LoadingIndicator';
import { COLOR_BADGE_TEXT } from '@cli/tui/ui/colors';
import { KeyHints } from '@cli/tui/ui/KeyHints';
import { useLiveNowMsSince } from '@cli/tui/useLiveNowMs';
import { currentUsageWindows } from '@ui/copy/subscriptionUsage';
import { subscriptionUsage } from '@texra/controllers/modelAccess/subscriptionUsage/subscriptionUsage';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import { loadModelOptions } from '@texra/model/setupCredentialAccess';
import {
  effectiveReasoningLevel,
  REASONING_LEVEL_LABELS,
} from '@texra/shared/model/modelPicker';

import {
  transientNotice as transientNoticeSignal,
  selectedRunId as selectedRunIdSignal,
  sessionMeta as sessionMetaSignal,
  childListFocused as childListFocusedSignal,
  childListHighlight,
  sessionListRunIds,
} from '../state/cliState';
import {
  killableRunId,
  resumableRunId,
  runViewOf,
  sessionView,
} from '../state/sessionView';
import { canStopRootRun as canStopRootRunSignal } from '../state/sessionRunState';
import { attentionRequests as attentionRequestsSignal } from '../state/approvalQueue';
import {
  modelAccessChanges,
  modelConnectionNeeded as modelConnectionNeededSignal,
} from '../modelConnection';
import { useSignal } from '../state/useSignal';
import {
  approvalQueueStatusKind,
  buildStatusBarDisplay,
  ctrlCActionFor,
} from './statusBarDisplay';
import type { ProcessServices } from '@texra-ai/worldline/host';
import type { ScopeRunner } from '../../scopeRunner';
import { useChatProcess } from '../chatProcess';
import { useMountScope } from '../state/useMountScope';

// Polling re-reads what another process changed; an in-process change to
// model access is followed at once.
const ROUTE_REFRESH = '10 seconds';
const QUOTA_REFRESH = '30 seconds';

interface StatusBarProps {
  /** True when the focused stream has a composer for slash commands and text. */
  readonly chatInputAvailable: boolean;
  readonly commandName: string;
  readonly foregroundInputActive: boolean;
  /** The active run's transcript holds a script's calls (Ctrl-O). */
  readonly scriptAvailable: boolean;
}

/**
 * The latest exit of `read(key)`: read at once, again on every tick of
 * `every` and every model-access change, a newer read interrupting the one in
 * flight; a new key or unmount interrupts the reads. A run of failures is one
 * value, so its report is said once. An undefined key reads nothing.
 */
function useFollowedRead<K extends string, A, E>(
  mount: ScopeRunner,
  key: K | undefined,
  read: (key: K) => Effect.Effect<A, E, ProcessServices>,
  every: Duration.Input,
): Exit.Exit<A, E> | undefined {
  const [latest, setLatest] = useState<{
    readonly key: K;
    readonly exit: Exit.Exit<A, E>;
  }>();
  useEffect(() => {
    if (key === undefined) return;
    const reads = mount.fork(
      Stream.merge(Stream.tick(every), modelAccessChanges).pipe(
        Stream.switchMap(() => Stream.fromEffect(Effect.exit(read(key)))),
        Stream.changesWith((a, b) => Exit.isFailure(a) && Exit.isFailure(b)),
        Stream.runForEach((exit) =>
          Effect.sync(() => setLatest({ key, exit })),
        ),
      ),
    );
    return () => reads.interruptUnsafe();
  }, [every, key, read, mount]);
  return latest !== undefined && latest.key === key ? latest.exit : undefined;
}

export function StatusBar(props: StatusBarProps): React.JSX.Element {
  const { roots } = useChatProcess();
  const mount = useMountScope();
  const { write: writeStderr } = useStderr();
  const activeRunId = useSignal(selectedRunIdSignal);
  const view = useSignal(sessionView());
  const sessionMeta = useSignal(sessionMetaSignal);
  const transientNotice = useSignal(transientNoticeSignal);
  const modelConnectionNeeded = useSignal(modelConnectionNeededSignal);
  const childListFocused = useSignal(childListFocusedSignal);
  const highlightedChild = runViewOf(view, useSignal(childListHighlight));
  const listedRuns = useSignal(sessionListRunIds);
  const { columns } = useWindowSize();
  // The Ctrl-C stop/exit hint derives from a signal, never from impure
  // session closures: memoized renders cache a closure's result on the
  // closure's identity, which froze the hint at its boot-time value for the
  // whole run.
  const canStop = useSignal(canStopRootRunSignal);
  const displayRun = runViewOf(view, activeRunId);
  // The run's cumulative usage: the same figure the subagent rows and the
  // exit summary present.
  const displayUsage =
    displayRun && !isEmptyUsage(displayRun.usage)
      ? displayRun.usage
      : undefined;
  // Use root-session access facts only before any stream exists.
  const accessModel =
    displayRun?.queuedModel ?? displayRun?.model ?? sessionMeta.model;

  // Which subscription, if any, would serve the selected stream's model on its
  // next request, plus its effective reasoning level for the status bar chip.
  // The completed usage snapshot supersedes the prospective route in display.
  // A probe failure is reported once per run of failures.
  const readRoute = useCallback(
    (model: string) =>
      loadModelOptions(roots, [model]).pipe(
        Effect.map(([option]) => {
          const effort = effectiveReasoningLevel(model, option?.efforts);
          return {
            usageRoute: option?.usageRoute,
            modelLabel: option?.label ?? getModelLabel(model),
            effortLabel:
              effort === undefined ? undefined : REASONING_LEVEL_LABELS[effort],
          };
        }),
      ),
    [roots],
  );
  const routeRead = useFollowedRead(
    mount,
    accessModel,
    readRoute,
    ROUTE_REFRESH,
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
  const proMode = accessModel
    ? selectModel(accessModel)?.request.mode === 'pro'
    : false;
  const modelChip = accessModel
    ? {
        label: joinFacts([
          probed?.modelLabel ?? getModelLabel(accessModel),
          probed?.effortLabel,
          proMode && 'Pro',
        ]),
        compact:
          probed?.effortLabel ??
          probed?.modelLabel ??
          getModelLabel(accessModel),
      }
    : undefined;
  const subscriptionProbeFailed =
    routeRead !== undefined &&
    Exit.isFailure(routeRead) &&
    displayUsage?.usageRoute === undefined;
  const modelAccess = displayUsage?.usageRoute ?? prospectiveRoute;

  // `subscriptionUsage` always succeeds (see its module): a failed request
  // is the usage record's `unknown`, not an error.
  // The plan whose quota is shown: the route of completed usage, else the
  // one the next request would take, when it bills a coding plan.
  const quotaPlan = codingPlanForUsageRoute(modelAccess)?.usageRoute;
  const readQuota = useCallback(
    (plan: KeyPlanRoute) => subscriptionUsage(roots, plan),
    [roots],
  );
  const quotaRead = useFollowedRead(mount, quotaPlan, readQuota, QUOTA_REFRESH);
  const runStartedAt = displayRun?.runStartedAt ?? undefined;
  const now = useLiveNowMsSince([runStartedAt]);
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

  // Nested-session location: the focused stream's label.
  const focusedLabel =
    displayRun?.parentId != null ? displayRun.label : undefined;

  const display = buildStatusBarDisplay(displayRun, view, {
    turn:
      runStartedAt === undefined
        ? undefined
        : {
            elapsedMs: now - runStartedAt,
            runningFrame: loadingFrameAt(now),
          },
    // Until a model is connected, the notice slot keeps saying how to connect
    // one; a real notice still wins while it shows.
    transientNotice:
      transientNotice ??
      (modelConnectionNeeded
        ? { kind: 'message', text: joinFacts(['No model connected', '/login']) }
        : undefined),
    commandName: props.commandName,
    approvalDepth: attention.length,
    approvalKind: approvalQueueStatusKind(
      attention.map((request) => request.payload.kind),
    ),
    modelChip,
    modelAccess,
    subscriptionProbeFailed,
    subscriptionQuota,
    approvalPolicy: sessionMeta.approvalPolicy,
    width: columns,
    ctrlCAction: ctrlCActionFor(displayRun, canStop),
    locationLabel: focusedLabel,
    foregroundInputActive: props.foregroundInputActive,
    childList: {
      focused: childListFocused,
      selectionKillable: killableRunId(highlightedChild) !== undefined,
      selectionResumable: resumableRunId(highlightedChild) !== undefined,
    },
    shortcuts: {
      chatInputAvailable: props.chatInputAvailable,
      holdAvailable:
        props.chatInputAvailable && displayRun != null && isWorking(displayRun),
      childNavigationAvailable: listedRuns.length > 0,
      parentNavigationAvailable: displayRun?.parentId != null,
      transcriptAvailable: (displayRun?.transcript.rows.length ?? 0) > 0,
      scriptAvailable: props.scriptAvailable,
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
                aria-hidden={segment.decorative}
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
