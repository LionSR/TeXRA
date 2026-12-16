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
import type { RuntimeCommand } from '@texra-ai/worldline/schemas';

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

export interface PendingApproval {
  /** The asking run and the request's id, as the view lists them. */
  readonly runId: RunId;
  readonly requestId: string;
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

/** Each run's pending request kinds in commit order: the badge the session
 *  list and the workflow popup paint on its row. */
export const pendingApprovalKindsByRun = computed(
  () =>
    new Map(
      Array.from(
        Map.groupBy(chatRequests.get(), (request) => request.runId),
        ([runId, requests]) => [
          runId,
          requests.map((request) => request.payload.kind),
        ],
      ),
    ),
);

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

/** The promoted run leads the modal and status bar. Each group keeps
 *  the order in which the requests arrived. */
export const attentionRequests = computed((): readonly PendingRequest[] => {
  const requests = chatRequests.get();
  const id = promoted.get();
  if (id === undefined) return requests;
  const first: PendingRequest[] = [];
  const rest: PendingRequest[] = [];
  for (const request of requests) {
    (request.runId === id ? first : rest).push(request);
  }
  return first.concat(rest);
});

/** The payload a card renders: the fact's, and a tool edit's with the
 *  preview `staged` for it. */
export function presentedPayload(
  request: PendingRequest,
  staged: ReadonlyMap<string, ToolEditPreviewRead>,
): TuiRequest | undefined {
  const payload = request.payload;
  switch (payload.kind) {
    case 'bash':
    case 'planApproval':
    case 'proposal':
    case 'userQuestion':
    case 'pluginTrust':
      return payload;
    case 'toolEdit': {
      // Presentable only once its preview is staged.
      const tui = staged.get(request.requestId);
      return tui === undefined ? undefined : { ...payload, tui };
    }
  }
  absurd(payload);
}

const firstUndecided = computed(() => {
  const done = decided.get();
  return attentionRequests.get().find(({ requestId }) => !done.has(requestId));
});

const currentGrant = computed(() => {
  const request = firstUndecided.get();
  return (
    request && offeredGrant(request, runViewOf(listing.get(), request.runId))
  );
});

/** The entry the modal shows: the first pending request, in the view's
 *  order under the promoted stream's lead, that this surface has not
 *  decided. A tool edit shows once its preview is staged, and a request
 *  asked after it waits behind it, so a card that becomes showable never
 *  replaces the one the user is answering. */
export const currentApproval = computed<PendingApproval | undefined>(() => {
  const request = firstUndecided.get();
  if (!request) return undefined;
  const payload = presentedPayload(request, stagedPresentations.get());
  if (!payload) return undefined;
  return {
    runId: request.runId,
    requestId: request.requestId,
    payload,
    grant: currentGrant.get() ?? null,
    decide: (surface, decision) => decideRequest(surface, request, decision),
  };
});

/** A descendant's request appears over the selected run. Requests in
 * other trees stay in the status bar until the user selects them. */
export const foregroundApproval = computed(() => {
  const request = currentApproval.get();
  if (!request) return undefined;
  const id = selectedRunId.get();
  if (request.runId === id) return request;
  const view = listing.get();
  return inRunTree(view, runViewOf(view, request.runId), id)
    ? request
    : undefined;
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
  const live = new Set(
    attentionRequests.get().map((request) => request.requestId),
  );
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

/**
 * Issue the runtime request one decision names; a rejection reads in the
 * conversation and puts `requestId` back on this surface, since the
 * durable request it answered is still pending and nobody else will re-ask.
 */
function issue(
  requests: SessionRequests,
  chat: ScopeRunner,
  runId: RunId,
  requestId: string,
  request: RuntimeCommand,
): void {
  const reopen = (): void => reopenRequest(requestId);
  chat.fork(
    requests.request(request).pipe(
      Effect.match({
        onFailure: (error) => {
          reopen();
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
        reopen();
        return Effect.map(reportRequestDefect(cause), (message) =>
          appendLocalErrorTranscript(message, runId),
        );
      }),
    ),
  );
}

/** Apply one decision: the `request.decide` the shared vocabulary names. */
function decideRequest(
  { requests, chat }: DecisionSurface,
  request: PendingRequest,
  decision: RunDecision,
): void {
  markDecided(request.requestId);
  issue(
    requests,
    chat,
    request.runId,
    request.requestId,
    runDecisionRequest(request, decision),
  );
}
