/**
 * How a script stage reads in every renderer (the progress view, the terminal
 * popup, `texra run`'s plain output): each call's status word, detail and
 * plain line, and the stage's summary, so one status cannot read two ways.
 */
import {
  type ScriptCallStatus,
  type ScriptCallView,
  type ScriptStageView,
} from '@texra-ai/worldline/transcript';
import {
  DETAIL_SEPARATOR,
  formatCostUsd,
  formatResultCount,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { runStatusLook, type StatusLook } from '@ui/copy/runStatus';

export const SCRIPT_CALL_STATUS_LABEL = Object.freeze({
  queued: 'Queued',
  running: 'Running',
  interrupted: 'Interrupted',
  finished: 'Finished',
  reused: 'Reused',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  failed: 'Failed',
  'not run': 'Not run',
} as const satisfies Record<ScriptCallStatus, string>);

/** How each call status is painted. A queued call has not started and a
 *  reused one ran nothing this time, so neither shows its tone's glyph. */
const SCRIPT_CALL_STATUS_LOOK: Readonly<Record<ScriptCallStatus, StatusLook>> =
  Object.freeze({
    queued: Object.freeze({ tone: 'neutral', glyph: 'circle-dot' }),
    running: Object.freeze({ tone: 'running' }),
    interrupted: Object.freeze({ tone: 'warning' }),
    finished: Object.freeze({ tone: 'success' }),
    reused: Object.freeze({ tone: 'success', glyph: 'clock-rotate-left' }),
    skipped: Object.freeze({ tone: 'neutral' }),
    cancelled: Object.freeze({ tone: 'neutral' }),
    failed: Object.freeze({ tone: 'danger' }),
    'not run': Object.freeze({ tone: 'neutral' }),
  });

/** How a call's row is painted: its status's look, except that a call
 *  waiting on the user reads as a run waiting on the user does. */
export function scriptCallLook(call: ScriptCallView): StatusLook {
  return call.detail?.kind === 'request'
    ? runStatusLook('waitingOnUser')
    : SCRIPT_CALL_STATUS_LOOK[call.status];
}

/** What a row says before its answer, in one line. */
function detailText(detail: NonNullable<ScriptCallView['detail']>): string {
  if (detail.kind === 'error') return detail.text;
  if (detail.kind !== 'request')
    return detail.kind === 'notRun'
      ? 'The task ended before this call started.'
      : 'Stopped with the task. Resume to continue.';
  const { payload } = detail;
  switch (payload.kind) {
    case 'bash':
      return `Run command: ${payload.data.command}`;
    case 'toolEdit':
      return `Edit file: ${payload.data.relativePath}`;
    case 'retry':
      return `Retry: ${payload.data.operation}`;
    case 'proposal':
      return 'Approve proposed agent';
    case 'planApproval':
      return 'Approve plan';
    case 'userQuestion':
      return 'Answer question';
    case 'pluginTrust':
      return `Trust plugin ${payload.data.plugin}`;
    default:
      return payload satisfies never;
  }
}

/** A row's one line: its `detail`, else its answer. */
export function scriptCallSummary(call: ScriptCallView): string | undefined {
  return call.detail === undefined ? call.summary : detailText(call.detail);
}

/** A call's one line: `Running: drafter · gpt-5 — Run command: make`. */
export function scriptCallLine(call: ScriptCallView): string {
  const detail = call.detail
    ? `${DETAIL_SEPARATOR}${detailText(call.detail)}`
    : '';
  return `${SCRIPT_CALL_STATUS_LABEL[call.status]}: ${joinFacts([call.label, ...call.facts])}${detail}`;
}

/** `3 agents · 1 needs you · $0.840`; a count or cost of zero is left out. */
export function scriptStageSummary(stage: ScriptStageView): string {
  return joinFacts([
    stage.agents > 0 && formatResultCount(stage.agents, 'agent'),
    stage.needsYou > 0 &&
      (stage.needsYou === 1 ? '1 needs you' : `${stage.needsYou} need you`),
    stage.costUsd > 0 && formatCostUsd(stage.costUsd),
  ]);
}
