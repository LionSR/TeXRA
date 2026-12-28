// The TUI's request surface.
//
// Which requests are pending, and in what order, is a session view fact:
// `view.requests` holds the requests this client can answer. This module
// owns only what the session view cannot: the
// presentation a host stages beside the fact (a tool edit's before and after
// text), the "decided here, not yet applied there" gap, and the
// jump-to-waiting lead.
// A decision leaves as the `request.decide` `runDecisionRequest` names (with
// the bypass a session-wide approval grants).

import { computed, signal } from '@lit-labs/signals';
import { Cause, Effect, absurd } from 'effect';

import { followPendingRequests } from '@texra-ai/worldline/host';
import {
  inRunTree,
  runViewOf,
  offeredGrant,
  type ApprovalBypassKind,
  type PendingRequest,
  type RequestPayload,
  type RunId,
} from '@texra-ai/worldline/schemas';
import {
  runDecisionRequest,
  type RunDecision,
} from '@texra/shared/session/surfaceDecision';
import type { ToolEditPreviewRead } from '@texra/controllers/approval/ToolEditApprovalController';

import { chatField, chatRequests, fieldOf, selectedRunId } from './cliState';
import { listing } from './sessionView';
import {
  appendLocalErrorTranscript,
  appendLocalRequestRejection,
  reportRequestDefect,
} from './transcript';
import type { Session } from '@texra-ai/worldline';
import type { ScopeRunner } from '../../scopeRunner';

/** A tool edit as its card shows it: the wire payload and the preview
 *  staged for it, or why there is none to show. */
export type ToolEditTuiRequest = Extract<
  RequestPayload,
  { kind: 'toolEdit' }
> & {
  readonly tui: ToolEditPreviewRead;
};

/**
 * The presented payload IS the wire {@link RequestPayload}, a tool edit with
 * its staged preview beside its `data`. A kind added to the wire union
 * appears here without an edit, so every `switch` below and in the modal
 * dispatcher stops compiling until the TUI handles it.
 */
export type TuiRequest =
  | Exclude<RequestPayload, { kind: 'toolEdit' }>
  | ToolEditTuiRequest;

/** Where a decision lands: the chat's session, here or in the service. */
export type SessionRequests = Pick<Session, 'request'>;

/** Requests from other projects have no selectable stream in this chat. */
type ChatRequest = PendingRequest & { readonly project?: Session };

interface PendingApproval extends Pick<
  ChatRequest,
  'runId' | 'requestId' | 'project'
> {
  readonly payload: TuiRequest;
  /** The run grant the request offers (`offeredGrant`): the one that
   *  answers it, none when a person answers it. */
  readonly grant: ApprovalBypassKind | null;
  /** Answer this request on `surface`, which the view that renders the
   *  modal holds: this entry is a level of a module-level computed, so it
   *  has none of its own to close over. */
  readonly decide: (surface: DecisionSurface, decision: RunDecision) => void;
}

/** Where a decision goes: the session its `request.decide` lands on, and
 *  the chat's runner that request runs on (a decision lands even when its
 *  modal has closed). */
interface DecisionSurface {
  readonly requests: SessionRequests;
  readonly chat: ScopeRunner;
}

/** This surface's part of the chat's state, which a new conversation
 *  starts empty: the pending requests themselves are the session view's,
 *  closed by the runs they belong to. */
export interface ApprovalSurface {
  /** Decided on this surface; hidden until the session view drops the
   *  fact. */
  readonly decided: ReadonlySet<string>;
  /** Jump-to-waiting: the focused stream's requests lead the order. */
  readonly promoted: RunId | undefined;
}

/** The preview staged for each listed tool edit, by request id. An entry
 *  lives as long as the view lists its request, which a run this terminal
 *  still holds keeps waiting on across `/clear`, so it is no part of a
 *  conversation's state: whoever staged it drops it. */
const stagedPresentations = signal<ReadonlyMap<string, ToolEditPreviewRead>>(
  new Map(),
);
const approvals = chatField('approvals');
const decided = fieldOf(approvals, 'decided');
const promoted = fieldOf(approvals, 'promoted');

const projectRequests = signal<
  readonly (ChatRequest & { readonly ahead: ReadonlySet<string> })[]
>([]);

/** Project views filter out requests controlled by another client. Keep
 * each beside the session that can answer it until its view drops it. */
export const followProjectRequests = (project: Session) =>
  followPendingRequests(project.view, (pending) => {
    // Sessions have independent orderings. A later question in the main
    // chat must not replace the card the user is already answering.
    const request = {
      ...pending,
      project,
      ahead: new Set(chatRequests.get().map(({ requestId }) => requestId)),
    };
    return Effect.acquireRelease(
      Effect.sync(() =>
        projectRequests.set([...projectRequests.get(), request]),
      ),
      () =>
        Effect.sync(() =>
          projectRequests.set(
            projectRequests.get().filter((r) => r !== request),
          ),
        ),
    );
  });

/** Preserve arrival order across projects. An explicit jump promotes
 * the selected run's requests within this chat. */
export const attentionRequests = computed((): readonly ChatRequest[] => {
  const requests = chatRequests.get();
  const others = projectRequests.get();
  const id = promoted.get();
  if (!others.length && id === undefined) return requests;
  const local =
    id === undefined
      ? requests
      : requests.toSorted(
          (a, b) => Number(b.runId === id) - Number(a.runId === id),
        );
  const ordered: ChatRequest[] = [];
  let next = 0;
  for (const request of others) {
    for (
      let ahead = local[next];
      ahead && request.ahead.has(ahead.requestId);
      ahead = local[++next]
    )
      ordered.push(ahead);
    ordered.push(request);
  }
  return [...ordered, ...local.slice(next)];
});

/** The ids of the requests still pending: what this surface remembers of any
 *  other can go. */
export const attentionRequestIds = computed(
  (): ReadonlySet<string> =>
    new Set(attentionRequests.get().map((request) => request.requestId)),
);

/** The payload a card renders: the fact's, and a tool edit's with the
 *  preview `staged` for it. */
export function presentedPayload(
  request: PendingRequest,
  staged: ReadonlyMap<string, ToolEditPreviewRead>,
): TuiRequest | undefined {
  const payload = request.payload;
  switch (payload.kind) {
    case 'bash':
    case 'toolCall':
    case 'proposal':
    case 'userQuestion':
    case 'pluginTrust':
      return payload;
    case 'toolEdit': {
      // Presentable only once its preview is staged.
      const tui = staged.get(request.requestId);
      return tui === undefined ? undefined : { ...payload, tui };
    }
    default:
      return absurd(payload);
  }
}

/** Whether a request's card shows over the selected run: one of its own or
 *  a descendant's. Other projects have no selectable stream here, so their
 *  cards show over any. */
function showsHere(request: Pick<ChatRequest, 'runId' | 'project'>): boolean {
  if (request.project) return true;
  const id = selectedRunId.get();
  const view = listing.get();
  return (
    request.runId === id || inRunTree(view, runViewOf(view, request.runId), id)
  );
}

/** A request that can show here leads: one waiting on a run the user is not
 *  looking at must not hold back this run's card. */
const firstUndecided = computed(() => {
  const done = decided.get();
  const waiting = attentionRequests
    .get()
    .filter(({ requestId }) => !done.has(requestId));
  return waiting.find(showsHere) ?? waiting[0];
});

const currentGrant = computed(() => {
  const request = firstUndecided.get();
  return (
    request &&
    offeredGrant(
      request,
      runViewOf(
        request.project?.view.current().listing ?? listing.get(),
        request.runId,
      ),
    )
  );
});

/** The entry the modal shows: the first request this surface has not
 *  decided, one that can show here before the rest (`firstUndecided`). A tool
 *  edit shows once its preview is staged, and a request asked after it waits
 *  behind it, so a card that becomes showable never replaces the one the user
 *  is answering. */
export const currentApproval = computed<PendingApproval | undefined>(() => {
  const request = firstUndecided.get();
  if (!request) return undefined;
  const payload = presentedPayload(request, stagedPresentations.get());
  if (!payload) return undefined;
  return {
    runId: request.runId,
    requestId: request.requestId,
    project: request.project,
    payload,
    grant: currentGrant.get() ?? null,
    decide: (surface, decision) => decideRequest(surface, request, decision),
  };
});

/** The entry whose card is on screen (`showsHere`). */
export const foregroundApproval = computed(() => {
  const request = currentApproval.get();
  return request && showsHere(request) ? request : undefined;
});

/**
 * Stable-partition the pending requests so `runId`'s lead, then re-read
 * the head. Used by jump-to-waiting: focusing a session surfaces that
 * session's request immediately.
 */
export function promoteApprovalsForRun(runId: RunId): void {
  promoted.set(runId);
}

/** Hide `requestId` from this surface; the ids the view has dropped since
 *  go with the write. */
function markDecided(requestId: string): void {
  const live = attentionRequestIds.get();
  decided.set(
    new Set([...decided.get()].filter((id) => live.has(id))).add(requestId),
  );
}

/** Publish the preview read for one listed tool edit, which its modal
 *  shows from here on, until it is dropped. */
export function stagePresentation(
  requestId: string,
  preview: ToolEditPreviewRead,
): void {
  stagedPresentations.set(
    new Map(stagedPresentations.get()).set(requestId, preview),
  );
}

/** Drop what one request staged, once the view no longer lists it. */
export function dropPresentation(requestId: string): Effect.Effect<void> {
  return Effect.sync(() => {
    const staged = stagedPresentations.get();
    if (!staged.has(requestId)) return;
    const remaining = new Map(staged);
    remaining.delete(requestId);
    stagedPresentations.set(remaining);
  });
}

/** Put a request the user answered on this surface back in front of them:
 *  the answer did not land, and the request is still pending. */
function reopenRequest(requestId: string): void {
  const next = new Set(decided.get());
  next.delete(requestId);
  decided.set(next);
}

/** Send to the asking project. A rejection reopens the card and reads in
 * this chat when the asking run has no transcript here. */
function decideRequest(
  { requests, chat }: DecisionSurface,
  request: ChatRequest,
  decision: RunDecision,
): void {
  const { requestId, project } = request;
  const runId = project ? undefined : request.runId;
  markDecided(requestId);
  chat.fork(
    (project ?? requests).request(runDecisionRequest(request, decision)).pipe(
      Effect.match({
        onFailure: (error) => {
          reopenRequest(requestId);
          appendLocalRequestRejection(error, runId);
        },
        onSuccess: () => undefined,
      }),
      // `match` recovers only the typed rejection; a collaborator that rejects
      // defects, and fire-and-forget would leave it an unhandled rejection.
      // A pure interruption is teardown, not a failure to report.
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.void;
        // The durable request never recorded the decision; reopen it the
        // same way a typed rejection does, or `currentApproval` keeps
        // filtering it out and the run waits with no UI.
        reopenRequest(requestId);
        return Effect.map(reportRequestDefect(cause), (message) =>
          appendLocalErrorTranscript(message, runId),
        );
      }),
    ),
  );
}
