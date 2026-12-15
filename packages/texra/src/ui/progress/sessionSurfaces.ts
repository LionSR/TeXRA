/**
 * The open sessions of one webview : one session view per session on the one webview runtime, one `Surface`
 * per session owned and persisted here, and the request round trip whose
 * responses land back on the surface (a follow-up rejected keeps its
 * draft, a picker returns its paths, a polish its text). The sidebar and
 * the editor tab hold one session; the Electron renderer holds one per
 * open project. A root assigns each session's three records to its shell and
 * forwards the shell's events here; nothing else reaches the host bridge
 * for a session, and a pane with Effect work of its own runs it on the
 * runtime this hands out.
 */
import { signal, type Signal } from '@lit-labs/signals';
import { Effect, HashMap, Result } from 'effect';

import type { BridgeError } from '@texra/shared/session/bridgeErrors';

import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type {
  HostOutcome,
  SessionWire,
} from '@texra/shared/session/sessionFrames';
import {
  applySurfaceAction,
  canSendFollowUp,
  EMPTY_DRAFT,
  loadSurface,
  persistSurface,
  PersistedSurfaceSchema,
  RunControlsSchema,
  pruneSurface,
  reconcileLaunch,
  runDraft,
  sameTaskList,
  shownRun,
  updateRun,
  type FollowUpDraft,
  type Surface,
  type SurfaceAction,
} from '@texra/shared/session/surface';
import { readState, type KeyValueStore } from '@ui/progress/PersistedState';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import { LAUNCH_FILE_LISTS } from '@ui/copy/fileSelectConfigs';

import { editedProposal, proposalApproval } from './proposalEdit';
import {
  installWebviewTransport,
  type WebviewTransport,
} from './sessionTransport';
import {
  sameRunListing,
  runViewOf,
  type OutcomeSchema,
  type SessionView,
  type RuntimeCommand,
  type RunId,
} from '@texra-ai/worldline/schemas';

type Outcome = typeof OutcomeSchema.Type;
/** How a request ended: its outcome, or the error it failed with. */
type Answer<A> = Result.Result<A, BridgeError>;

/** One open session as the root holds it: its three records as signals. */
export interface SessionSurface {
  readonly key: string;
  readonly view$: Signal.State<SessionView>;
  readonly surface$: Signal.State<Surface>;
  readonly host$: Signal.State<HostSnapshot | null>;
}

export interface SessionSurfaces {
  runtime: WebviewTransport['runtime'];
  /** One message from the host's session channel. */
  receive(data: unknown): void;
  /** Show the active project, keep the others listed, and close the rest.
   *  Returns all open session keys, including the active one. */
  sync(active: string, ...open: string[]): ReadonlySet<string>;
  get(key: string): SessionSurface | undefined;
  /** Apply a surface action to one session's surface. */
  act(key: string, action: SurfaceAction): void;
  /** A host request answered to its caller, not presented on the surface. */
  answer: WebviewTransport['hostRequest'];
  /**
   * Send the shell's events (`uiEvents.ts`) dispatched under `root` to the
   * session `sessionOf` names: a runtime or host request, a surface
   * action, or the composer's Send (a follow-up to the selected run, else a
   * launch from the launcher's instruction). Returns the removal.
   */
  listen(
    root: HTMLElement,
    sessionOf: (event: Event) => string | undefined,
  ): () => void;
  /** A conversation became visible without a session change. */
  markSeen(key: string | undefined): void;
  /** Follow each open session and mark the visible run as seen while
   *  the window has focus. A transcript fragment affects only its own
   *  conversation, never the project list. Returns the unsubscribe. */
  follow(
    shown: () => string | undefined,
    onChange: (session: SessionSurface, listingChanged: boolean) => void,
  ): () => void;
  dispose(): void;
}

/** Where a picked path list lands on the launch surface. */
function withPickedPaths(
  launch: Surface['launch'],
  fileType: Extract<HostCommand, { kind: 'useCurrentFile' }>['fileType'],
  paths: readonly string[],
): Partial<Surface['launch']> {
  const field = LAUNCH_FILE_LISTS[fileType];
  return { [field]: [...new Set([...launch[field], ...paths])] };
}

export function createSessionSurfaces(options: {
  readonly storage: KeyValueStore;
  readonly post: (message: SessionWire) => void;
  /** A host with multiple panes reveals the conversation on a selection
   *  from the user or a notification, even when the run was already selected. */
  readonly onSelect?: (key: string) => void;
}): SessionSurfaces {
  const transport = installWebviewTransport(options.post);
  interface Held extends SessionSurface {
    followSelection(): void;
    unsubscribe(): void;
  }
  const held = new Map<string, Held>();
  let notify: ((entry: Held, listingChanged: boolean) => void) | undefined;

  function setSurface(entry: Held, next: Surface): void {
    const previous = entry.surface$.get();
    if (next === previous) return;
    entry.surface$.set(next);
    if (
      next.drafts !== previous.drafts ||
      next.launch !== previous.launch ||
      shownRun(next) !== shownRun(previous) ||
      next.requestDrafts !== previous.requestDrafts ||
      next.drawerOpen !== previous.drawerOpen ||
      next.projectName !== previous.projectName
    )
      options.storage.update(`surface:${entry.key}`, persistSurface(next));
    if (next.runs !== previous.runs) {
      options.storage.update(`runControls:${entry.key}`, {
        runs: [...next.runs].map(([id, run]) => [
          id,
          {
            expanded: run.expanded,
            groups: [...run.disclosures],
            seen: run.seen,
          },
        ]),
      } satisfies typeof RunControlsSchema.Type);
    }
  }

  function act(entry: Held, action: SurfaceAction): void {
    // An input event or a delayed reply cannot restore a deleted draft.
    if (
      action.kind === 'draft' &&
      !HashMap.has(entry.view$.get().runs, action.runId)
    )
      return;
    setSurface(entry, applySurfaceAction(entry.surface$.get(), action));
  }

  function open(key: string, active: string): void {
    const persisted = readState(
      options.storage,
      `surface:${key}`,
      PersistedSurfaceSchema,
    );
    const controls = readState(
      options.storage,
      `runControls:${key}`,
      RunControlsSchema,
    );
    const surface$ = signal(loadSurface(key, persisted, controls));
    // Every project needs its listing for approvals. A restored selection
    // needs history only on first visit. Keep following it across switches.
    let subscribed = key === active ? shownRun(surface$.get()) : undefined;
    const session = transport.open(key, subscribed ?? null);
    // The ref's initial value precedes listing replay. Only subsequent
    // publications have complete membership and can authorize pruning.
    const beforeReplay = session.view$.get();
    const entry: Held = {
      key,
      view$: session.view$,
      surface$,
      host$: session.host$,
      followSelection() {
        const selected = shownRun(surface$.get());
        if (selected !== (subscribed ?? null))
          transport.subscribe(key, selected);
        subscribed = selected;
      },
      unsubscribe: () => undefined,
    };
    // The per-run maps drop what the view no longer holds, the
    // launcher's selections follow the host's catalogs, and the transcript
    // subscription follows the selection.
    let listing = beforeReplay;
    let host = session.host$.get();
    let surface = surface$.get();
    entry.unsubscribe = subscribeToSignalChanges(
      [session.view$, surface$, session.host$],
      () => {
        const view = session.view$.get();
        const snapshot = session.host$.get();
        const current = surface$.get();
        const changed = !sameRunListing(listing, view);
        let next = current;
        if (
          view !== beforeReplay &&
          (changed ||
            surface.shown !== current.shown ||
            surface.arriving !== current.arriving ||
            surface.runs !== current.runs)
        )
          next = pruneSurface(next, view);
        if (
          snapshot &&
          (snapshot !== host ||
            next.launch !== surface.launch ||
            next.shown !== surface.shown)
        )
          next = reconcileLaunch(next, snapshot);
        setSurface(entry, next);
        if (subscribed !== undefined && next !== surface)
          entry.followSelection();
        const refresh =
          changed ||
          host !== snapshot ||
          surface.projectName !== next.projectName ||
          !sameTaskList(surface, next);
        listing = view;
        host = snapshot;
        surface = next;
        notify?.(entry, refresh);
      },
    );
    held.set(key, entry);
  }

  // An asynchronous operation keeps the draft that started it (`origin`:
  // a run's, or the launch form's when null), even if selection changes
  // before its response.
  function draftText(entry: Held, origin: RunId | null): string {
    const surface = entry.surface$.get();
    return origin === null
      ? surface.launch.instruction
      : runDraft(surface, origin).text;
  }

  function setDraftText(entry: Held, origin: RunId | null, text: string): void {
    act(
      entry,
      origin === null
        ? { kind: 'launch', patch: { instruction: text } }
        : { kind: 'draft', runId: origin, patch: { text } },
    );
  }

  /** The error a rejected request shows; null for success and for a
   *  cancellation, which needs no notice. */
  function shownError(result: Answer<unknown>): Surface['requestError'] {
    if (Result.isSuccess(result)) return null;
    const error = result.failure;
    return error._tag === 'Cancelled' ? null : error;
  }

  function presentResult(entry: Held, result: Answer<unknown>): void {
    const error = shownError(result);
    if (error !== null) {
      setSurface(entry, { ...entry.surface$.get(), requestError: error });
    }
  }

  /** The answer to a `host.request`, applied to the surface. */
  function applyHostOutcome(
    entry: Held,
    request: HostCommand,
    origin: RunId | null,
    result: Answer<HostOutcome>,
  ): void {
    if (Result.isFailure(result)) return;
    const outcome = result.success;
    const { launch } = entry.surface$.get();
    switch (request.kind) {
      case 'pickFiles':
      case 'useCurrentFile':
      case 'addOpenedFiles':
      case 'attachDroppedFiles': {
        if (outcome.kind !== 'files') return;
        act(entry, {
          kind: 'launch',
          patch: withPickedPaths(launch, request.fileType, outcome.paths),
        });
        return;
      }
      case 'savePastedImage': {
        if (outcome.kind !== 'savedImage') return;
        // The launcher has no image draft, so the stored file joins its
        // media list as a picker's paths would; a follow-up draft holds the
        // chip under the pasted name and the send carries the stored file.
        if (origin === null) {
          act(entry, {
            kind: 'launch',
            patch: withPickedPaths(launch, 'media', [outcome.path]),
          });
          return;
        }
        const draft = entry.surface$.get().drafts.get(origin);
        if (!draft) return;
        act(entry, {
          kind: 'draft',
          runId: origin,
          patch: {
            images: draft.images.map((image) =>
              image.fileName === request.fileName
                ? { ...image, media: outcome.path }
                : image,
            ),
          },
        });
        return;
      }
      case 'polish':
        // A reply to an earlier text cannot replace edits made while it ran.
        if (
          outcome.kind === 'text' &&
          draftText(entry, origin).trim() === request.text
        ) {
          setDraftText(entry, origin, outcome.text);
        }
        return;
      case 'record':
        if (request.action.kind === 'start' && outcome.kind === 'text') {
          const current = draftText(entry, origin).trimEnd();
          setDraftText(
            entry,
            origin,
            current ? `${current} ${outcome.text}` : outcome.text,
          );
        }
        return;
      case 'launch':
        if (launch.instruction === request.launch.instruction) {
          act(entry, {
            kind: 'launch',
            patch: { instruction: '', skills: [], chat: null },
          });
        }
        return;
      default:
        return;
    }
  }

  /** A rejection is the surface's to show, on every host: the wire carries
   *  its reason and its guide link. */
  function applyHostAnswer(
    entry: Held,
    request: HostCommand,
    origin: RunId | null,
    result: Answer<HostOutcome>,
  ): void {
    presentResult(entry, result);
    applyHostOutcome(entry, request, origin, result);
  }

  /** Mark `key` busy in the surface's `field` now, so a second click finds
   *  it so, and clear it however `program` ends. */
  function busyWhile(
    entry: Held,
    field: 'sending' | 'polishing' | 'deleting',
    key: string,
    program: Effect.Effect<void>,
  ): Effect.Effect<void> {
    const update = (change: (keys: Set<string>) => void) => {
      const current = entry.surface$.get();
      const keys = new Set<string>(current[field]);
      change(keys);
      setSurface(entry, { ...current, [field]: keys });
    };
    update((keys) => keys.add(key));
    return program.pipe(
      Effect.ensuring(Effect.sync(() => update((keys) => keys.delete(key)))),
    );
  }

  function hostRequestFor(entry: Held, request: HostCommand): void {
    const surface = entry.surface$.get();
    let runId = shownRun(surface);
    if (request.kind === 'record' && request.action.kind === 'start') {
      runId = request.action.target === 'launch' ? null : request.action.target;
    }
    const target = runId ?? 'launch';
    // Built when it runs: a click that finds the stream busy sends nothing.
    const exchange = Effect.flatMap(
      Effect.suspend(() =>
        Effect.result(transport.hostRequest({ session: entry.key, request })),
      ),
      (result) =>
        Effect.sync(() => applyHostAnswer(entry, request, runId, result)),
    );
    if (request.kind === 'polish') {
      if (surface.polishing.has(target)) return;
      transport.run(entry.key, busyWhile(entry, 'polishing', target, exchange));
      return;
    }
    // A second Send before the host accepts the launch would start a
    // second run, so the launch claims its stream like a follow-up does.
    if (request.kind === 'launch') {
      if (surface.sending.has('launch')) return;
      transport.run(entry.key, busyWhile(entry, 'sending', 'launch', exchange));
      return;
    }
    transport.run(entry.key, exchange);
  }

  function runtimeRequestFor(entry: Held, request: RuntimeCommand): void {
    const { key } = entry;
    const runId = 'runId' in request ? request.runId : null;
    if (
      (request.kind === 'followUp.send' &&
        entry.surface$.get().sending.has(request.runId)) ||
      (request.kind === 'run.delete' &&
        entry.surface$.get().deleting.has(request.runId))
    )
      return;
    // A new request on the run retires the answer to the last one.
    if (
      runId !== null &&
      entry.surface$.get().runs.get(runId)?.rejected !== undefined
    ) {
      setSurface(
        entry,
        updateRun(entry.surface$.get(), runId, (run) => ({
          ...run,
          rejected: undefined,
        })),
      );
    }
    // Keep text and images until the send is accepted. A rejection needs
    // no restoration, and a later edit remains independent of this send.
    const submitted =
      request.kind === 'followUp.send'
        ? entry.surface$.get().drafts.get(request.runId)
        : undefined;
    // Read before the answer: the view may retire the request, and the
    // form's hold on it, before the response arrives.
    const fromForm =
      request.kind === 'request.decide' &&
      isProposalForm(entry.surface$.get(), request.requestId);
    const answered = (result: Answer<Outcome>) =>
      Effect.sync(() =>
        applyRuntimeAnswer(entry, request, result, submitted, fromForm),
      );
    const exchange = Effect.flatMap(
      Effect.result(transport.runtimeRequest({ session: key, request })),
      answered,
    );
    transport.run(
      key,
      request.kind === 'followUp.send'
        ? busyWhile(entry, 'sending', request.runId, exchange)
        : request.kind === 'run.delete'
          ? busyWhile(entry, 'deleting', request.runId, exchange)
          : exchange,
    );
  }

  /** Whether the launch form is open on the proposal `requestId` asks. */
  function isProposalForm(surface: Surface, requestId: string): boolean {
    return (
      surface.shown._tag === 'Proposal' && surface.shown.requestId === requestId
    );
  }

  function applyRuntimeAnswer(
    entry: Held,
    request: RuntimeCommand,
    result: Answer<Outcome>,
    submitted: FollowUpDraft | undefined,
    fromForm: boolean,
  ): void {
    const runId = 'runId' in request ? request.runId : null;
    presentResult(entry, result);
    // A rejected runtime request is also shown on the run it was made on:
    // that run's controls paint it, and nothing here swallows it.
    const error = shownError(result);
    if (error !== null && runId !== null) {
      setSurface(
        entry,
        updateRun(entry.surface$.get(), runId, (run) => ({
          ...run,
          rejected: error,
        })),
      );
    }
    // The form's approval went through: back to the run that asked, where
    // its child starts.
    if (
      Result.isSuccess(result) &&
      fromForm &&
      request.kind === 'request.decide'
    ) {
      act(entry, { kind: 'launch', patch: { instruction: '' } });
      act(entry, { kind: 'select', runId: request.runId });
    }
    // A decision the runtime accepted answers its request, so the card's
    // unsent draft (kept under the request's id) goes with it.
    if (
      Result.isSuccess(result) &&
      request.kind === 'request.decide' &&
      entry.surface$.get().requestDrafts.has(request.requestId)
    ) {
      act(entry, {
        kind: 'requestDraft',
        key: request.requestId,
        draft: null,
      });
    }
    if (request.kind !== 'followUp.send' || Result.isFailure(result)) return;
    if (
      submitted !== undefined &&
      entry.surface$.get().drafts.get(request.runId) === submitted
    ) {
      act(entry, {
        kind: 'draft',
        runId: request.runId,
        patch: EMPTY_DRAFT,
      });
    }
  }

  /** A follow-up sends once the host has stored every pasted image; an
   *  empty draft, like an empty launcher instruction, sends nothing. */
  function submit(entry: Held): void {
    const surface = entry.surface$.get();
    const view = entry.view$.get();
    const runId = shownRun(surface);
    if (runId !== null) {
      const run = runViewOf(view, runId);
      const draft = runDraft(surface, runId);
      // The same decision the composer's Send takes, from the same view
      // fields: a run that ended or that another process owns takes no
      // follow-up, however the send was reached.
      if (!run || !canSendFollowUp(run, draft)) return;
      const text = draft.text.trim();
      const media = draft.images.flatMap((image) =>
        image.media === null ? [] : [image.media],
      );
      runtimeRequestFor(entry, {
        kind: 'followUp.send',
        runId,
        text: text === '' ? '(image)' : text,
        ...(media.length > 0 && { media }),
      });
      return;
    }
    const { launch } = surface;
    const instruction = launch.instruction.trim();
    if (instruction === '') return;
    // Open on a proposal, the form approves it with the form's changes.
    const edited = editedProposal(surface, view);
    if (edited !== null) {
      const { data } = edited;
      // A task works over its input or media files, as its program asks.
      if (
        data.task &&
        launch.inputFiles.length === 0 &&
        launch.mediaFiles.length === 0
      ) {
        act(entry, {
          kind: 'reportError',
          reason: 'Choose an input or media file first.',
        });
        return;
      }
      runtimeRequestFor(entry, {
        kind: 'request.decide',
        runId: edited.runId,
        requestId: edited.requestId,
        decision: proposalApproval(data, { ...launch, instruction }),
      });
      return;
    }
    hostRequestFor(entry, { kind: 'launch', launch });
  }

  function dispatch(entry: Held, action: SurfaceAction): void {
    act(entry, action);
    if (
      action.kind === 'select' ||
      action.kind === 'selectNew' ||
      action.kind === 'selectOnArrival'
    )
      options.onSelect?.(entry.key);
  }

  transport.onSurfaceAction((key, action) => {
    const entry = held.get(key);
    if (!entry) return;
    if (action.kind === 'submit') submit(entry);
    else if (action.kind !== 'showSessions') dispatch(entry, action);
    // Show Sessions opens the newest session only from the New-task state,
    // and not over a run the window just started that is still on its way.
    else if (
      shownRun(entry.surface$.get()) === null &&
      entry.surface$.get().arriving === null
    ) {
      dispatch(entry, { kind: 'select', runId: action.runId });
    }
  });

  function seen(key: string | undefined): void {
    const entry = key === undefined ? undefined : held.get(key);
    if (entry && document.hasFocus())
      act(entry, { kind: 'seen', view: entry.view$.get() });
  }

  return {
    receive: transport.receive,
    sync(active, ...openKeys) {
      const keys = new Set(openKeys).add(active);
      // A closed session's surface stays persisted for its next opening;
      // its graph is released now, and its next opening builds a fresh one.
      for (const [key, entry] of held) {
        if (keys.has(key)) continue;
        held.delete(key);
        entry.unsubscribe();
        transport.close(key);
      }
      for (const key of keys) {
        const entry = held.get(key);
        if (!entry) open(key, active);
        else if (key === active) entry.followSelection();
      }
      return keys;
    },
    get: (key) => held.get(key),
    act(key, action) {
      const entry = held.get(key);
      if (entry) dispatch(entry, action);
    },
    runtime: transport.runtime,
    answer: transport.hostRequest,
    listen(root, sessionOf) {
      const entryOf = (event: Event) => {
        const key = sessionOf(event);
        return key === undefined ? undefined : held.get(key);
      };
      const onRuntime = (event: CustomEvent<RuntimeCommand>) => {
        const entry = entryOf(event);
        if (entry) runtimeRequestFor(entry, event.detail);
      };
      const onHost = (event: CustomEvent<HostCommand>) => {
        const entry = entryOf(event);
        if (entry) hostRequestFor(entry, event.detail);
      };
      const onSurface = (event: CustomEvent<SurfaceAction>) => {
        const entry = entryOf(event);
        if (entry) dispatch(entry, event.detail);
      };
      const onSubmit = (event: Event) => {
        const entry = entryOf(event);
        if (entry) submit(entry);
      };
      root.addEventListener('runtime-request', onRuntime);
      root.addEventListener('host-request', onHost);
      root.addEventListener('surface-action', onSurface);
      root.addEventListener('composer-submit', onSubmit);
      return () => {
        root.removeEventListener('runtime-request', onRuntime);
        root.removeEventListener('host-request', onHost);
        root.removeEventListener('surface-action', onSurface);
        root.removeEventListener('composer-submit', onSubmit);
      };
    },
    markSeen: seen,
    follow(shown, onChange) {
      const markSeen = () => seen(shown());
      notify = (entry, listingChanged) => {
        if (listingChanged) markSeen();
        onChange(entry, listingChanged);
      };
      window.addEventListener('focus', markSeen);
      return () => {
        notify = undefined;
        window.removeEventListener('focus', markSeen);
      };
    },
    dispose() {
      for (const entry of held.values()) entry.unsubscribe();
      held.clear();
      transport.dispose();
    },
  };
}
