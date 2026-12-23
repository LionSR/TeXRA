/**
 * One connection and one persisted surface per open project. A sidebar
 * or editor tab opens one project. The desktop can hold several on the
 * same runtime. Requests belong to the surface that made them, even after
 * the user switches projects or starts editing the next draft.
 */
// Third-party imports
import { signal, type Signal } from '@lit-labs/signals';
import { Effect, HashMap, ManagedRuntime, Result, Schema } from 'effect';

// Local imports - session and host commands
import type { BridgeError } from '@texra/shared/session/bridgeErrors';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import {
  viewDiagnosticsLayer,
  withForkFailureReporting,
} from '@texra-ai/worldline/transcript';
import {
  ServerEnvelopeSchema,
  type HostOutcome,
} from '@texra/shared/session/sessionFrames';
import {
  appendDraft,
  applySurfaceAction,
  canSend,
  clearLaunched,
  EMPTY_DRAFT,
  launchDraft,
  launchWithImages,
  loadSurface,
  persistSurface,
  PersistedSurfaceSchema,
  RunControlsSchema,
  pruneSurface,
  reconcileLaunch,
  runDraft,
  shownRun,
  updatePastedImage,
  updateRun,
  type FollowUpDraft,
  type Surface,
  type SurfaceAction,
  type SurfaceCommand,
} from '@texra/shared/session/surface';
import {
  PageFileUnreadable,
  type PageLook,
  type PageReport,
} from '@texra/shared/session/livePage';
import { requestErrorText } from '@ui/copy/requestErrors';
import { drawPage } from '@ui/liveView/LiveView';
import { readState, type KeyValueStore } from '@ui/progress/PersistedState';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import { LAUNCH_FILE_LISTS } from '@ui/copy/fileSelectConfigs';
import type { IconName } from '@ui/wa/iconNames';

import { agentAncestors } from './desktopActivity';
import { readFileAsBase64 } from './clipboardImages';
import { editedProposal, proposalApproval } from './proposalEdit';
import type {
  PageSession,
  PastedImage,
  ProjectImage,
  ProjectImageSource,
  ShownPage,
} from './uiEvents';
import {
  connectSession,
  type SessionConnection,
  type SessionSource,
  type WireSurfaceAction,
} from './sessionTransport';
import {
  runViewOf,
  selectedRunOf,
  transcriptOf,
  type SelectedRunSchema,
  type OutcomeSchema,
  type RunId,
} from '@texra-ai/worldline/schemas';

type Outcome = typeof OutcomeSchema.Type;
/** How a request ended: its outcome, or the error it failed with. */
type Answer<A> = Result.Result<A, BridgeError>;

/** An external conversation the host can open, optionally at one message. */
export interface ConversationOrigin {
  readonly label: string;
  readonly icon: IconName;
  readonly description: string;
  readonly open: (url?: string) => void;
}

/** One open session as the root holds it: its three records as signals. */
export interface SessionSurface extends Pick<
  SessionConnection,
  'view$' | 'host$' | 'hostRequest'
> {
  readonly key: string;
  readonly surface$: Signal.State<Surface>;
  /** A delivered job's answer. The disclosure alone holds its text. */
  readonly readJobResult: (
    job: typeof SelectedRunSchema.Type,
  ) => Signal.State<string>;
  /** The opening of a task's newest answer; empty until it is read, and for
   *  a task with none. */
  readonly readLatestReply: (
    task: typeof SelectedRunSchema.Type,
  ) => Signal.State<string>;
  /** A picture named by a project path or a stored media item. */
  readonly readImage: (
    source: ProjectImageSource,
  ) => Signal.State<ProjectImage>;
}

export interface SessionSurfaces {
  readonly runtime: ManagedRuntime.ManagedRuntime<never, never>;
  /** One message from the host's session channel. */
  receive(data: unknown): void;
  /** Show the active project, keep the others listed, and close the rest.
   *  Returns all open session keys, including the active one. */
  sync(active: string, ...open: string[]): ReadonlySet<string>;
  get(key: string): SessionSurface | undefined;
  /** Apply a surface action to one session's surface. */
  act(key: string, action: SurfaceAction): void;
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
   *  the window has focus. Only live text waits for the next paint.
   *  Selections, drafts and requests reach the next input event. */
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

/** Pages the person used, by the page's own key. */
type PagesUsed = Map<string, { readonly page: ShownPage }>;

/** The longest state of a page that a message carries. */
const MAX_PAGE_STATE = 4000;

/**
 * What a message says of the pages used since the last one: their names, and
 * the state each keeps with `tell`. It is part of the message, so the person
 * sees what was sent. The page wrote its title and its state, which could say
 * anything, so each stays on one line in a code span that it cannot close.
 */
function pagesUsed(pages: Iterable<{ readonly page: ShownPage }>): string {
  const code = (text: string) =>
    `\`${text.replaceAll(/[\r\n\u2028\u2029]+/g, ' ').replaceAll('`', '\\u0060')}\``;
  const uses = Array.from(pages, ({ page }) => {
    const name = code(page.name);
    const { state } = page;
    if (state === undefined) return name;
    if (state.length > MAX_PAGE_STATE)
      return `${name} (its state is too long to send: ${state.length} characters)`;
    return `${name} ${code(state)}`;
  });
  return uses.length === 0 ? '' : `\n\n[Pages used: ${uses.join(', ')}]`;
}

export function createSessionSurfaces(
  options: SessionSource & {
    readonly storage: KeyValueStore;
    /** A host with multiple panes reveals the conversation on a selection
     *  from the user or a notification, even when the run was already selected. */
    readonly onDesktopSelect?: (key: string) => void;
  },
): SessionSurfaces {
  const runtime = withForkFailureReporting(
    ManagedRuntime.make(viewDiagnosticsLayer),
  );
  interface Held extends SessionSurface, SessionConnection {
    /** The live pages on the person's screen. */
    readonly pages: Set<ShownPage>;
    /** Those the person used since their last message to each run, by the
     *  page itself: a conversation shown again draws its pages anew. Each use
     *  is a new record, so one made while a message is sent outlives it. */
    readonly pagesUsed: Map<RunId, PagesUsed>;
    followSelection(): void;
    close(): void;
  }
  const held = new Map<string, Held>();
  let notify:
    | ((entry: Held, listingChanged: boolean, surfaceChanged: boolean) => void)
    | undefined;

  function setSurface(entry: Held, next: Surface): void {
    const previous = entry.surface$.get();
    if (next === previous) return;
    entry.surface$.set(next);
    if (
      next.drafts !== previous.drafts ||
      next.launch !== previous.launch ||
      next.shown !== previous.shown ||
      next.requestDrafts !== previous.requestDrafts ||
      next.drawerOpen !== previous.drawerOpen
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
      !HashMap.has(entry.view$.get().listing.runs, action.runId)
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
    const session = connectSession(
      runtime,
      key,
      subscribed ?? null,
      options,
      (action) => receiveAction(entry, action),
    );
    // The ref's initial value precedes listing replay. Only subsequent
    // publications have complete membership and can authorize pruning.
    const beforeReplay = session.view$.get();
    // A message that is still arriving is drawn again with each fragment,
    // so a picture is read once for as long as the session stands at the
    // same commit. After a commit a run may have rewritten a project file:
    // the next message that names it reads it again, showing the earlier
    // read until the new one arrives. Stored media never changes, so only a
    // failed read of it is tried again.
    const images = new Map<
      string,
      { cursor: number; image: Signal.State<ProjectImage> }
    >();
    const readText = (request: HostCommand, loading: string) => {
      const text = signal(loading);
      session.run(
        session.hostRequest(request).pipe(
          Effect.match({
            onFailure: (error) => text.set(requestErrorText(error)),
            onSuccess: (answer) =>
              text.set(
                answer.kind === 'text'
                  ? answer.text
                  : 'No result was returned.',
              ),
          }),
        ),
      );
      return text;
    };
    const entry: Held = {
      ...session,
      key,
      surface$,
      pages: new Set(),
      pagesUsed: new Map(),
      readImage(source) {
        const { cursor } = session.view$.get();
        const key =
          typeof source === 'string'
            ? `path:${source}`
            : `media:${source.digest}`;
        const read = images.get(key);
        if (
          read &&
          (read.cursor === cursor ||
            (typeof source !== 'string' &&
              !('error' in (read.image.get() ?? {}))))
        )
          return read.image;
        const image = signal<ProjectImage>(read?.image.get() ?? null);
        images.set(key, { cursor, image });
        session.run(
          session
            .hostRequest(
              typeof source === 'string'
                ? {
                    kind: 'workspaceFile',
                    action: { kind: 'readImage', path: source },
                  }
                : { kind: 'readMedia', media: source },
            )
            .pipe(
              Effect.match({
                onFailure: (error) =>
                  image.set({ error: requestErrorText(error) }),
                onSuccess: (answer) =>
                  image.set(
                    answer.kind === 'image'
                      ? { url: answer.url }
                      : { error: 'No picture was returned.' },
                  ),
              }),
            ),
        );
        return image;
      },
      readJobResult: (run) =>
        readText({ kind: 'readJobResult', run }, 'Loading result…'),
      readLatestReply: (run) => readText({ kind: 'readLatestReply', run }, ''),
      followSelection() {
        const selected = shownRun(surface$.get());
        if (selected !== (subscribed ?? null))
          entry.run(session.shell.set(selected === null ? [] : [selected]));
        subscribed = selected;
      },
      close() {
        held.delete(key);
        unsubscribe();
        session.disconnect();
      },
    };
    // The per-run maps drop what the view no longer holds, the
    // launcher's selections follow the host's catalogs, and the transcript
    // subscription follows the selection.
    let previousView = beforeReplay;
    let host = session.host$.get();
    let surface = surface$.get();
    const unsubscribe = subscribeToSignalChanges(
      [session.view$, surface$, session.host$],
      () => {
        const view = session.view$.get();
        const snapshot = session.host$.get();
        const current = surface$.get();
        const changed = previousView.listing !== view.listing;
        // A text fragment cannot change a draft, selection, or the set
        // of tasks. Only the displayed transcript can need a frame.
        if (
          !changed &&
          previousView !== beforeReplay &&
          snapshot === host &&
          current === surface &&
          (current.arriving === null || view.cursor < current.arriving.cursor)
        ) {
          const selected = shownRun(current);
          if (
            selected !== null &&
            transcriptOf(view, selected) !==
              transcriptOf(previousView, selected)
          )
            notify?.(entry, false, false);
          previousView = view;
          return;
        }
        let next = current;
        const checkedAt =
          previousView !== beforeReplay && surface.runs === current.runs
            ? previousView
            : undefined;
        if (
          view !== beforeReplay &&
          (changed ||
            !checkedAt ||
            surface.shown !== current.shown ||
            surface.arriving !== current.arriving ||
            (current.arriving !== null &&
              view.cursor >= current.arriving.cursor))
        ) {
          next = pruneSurface(next, view, checkedAt);
          // On desktop, a restored or newly finished job belongs to its
          // nearest agent. Choose it before subscribing or revealing any pane.
          if (options.onDesktopSelect) {
            const job = runViewOf(view.listing, shownRun(next));
            if (
              job &&
              job.identity.kind !== 'agent' &&
              job.standing.kind === 'ended'
            ) {
              const agent = agentAncestors(view.listing, job).next().value;
              if (agent)
                next = applySurfaceAction(next, {
                  kind: 'select',
                  runId: agent.id,
                });
            }
          }
        }
        if (
          snapshot &&
          (snapshot !== host ||
            next.launch !== surface.launch ||
            next.shown !== surface.shown)
        )
          next = reconcileLaunch(next, snapshot);
        setSurface(entry, next);
        const surfaceChanged = next !== surface;
        if (subscribed !== undefined && surfaceChanged) entry.followSelection();
        const refresh =
          changed ||
          host !== snapshot ||
          surface.runs !== next.runs ||
          surface.search !== next.search ||
          shownRun(surface) !== shownRun(next);
        previousView = view;
        host = snapshot;
        surface = next;
        notify?.(entry, refresh, surfaceChanged);
      },
    );
    held.set(key, entry);
    // A local client can publish its selection immediately. Register the
    // session and its signal listeners before reading any host actions.
    entry.run(session.follow);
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
    presentResult(entry, result);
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
        setSurface(entry, clearLaunched(entry.surface$.get(), request.launch));
        return;
      default:
        return;
    }
  }

  /** Read a pasted image and have the host store it. The person may switch
   *  runs or move the message meanwhile, so each step finds the image by its
   *  name. One that cannot be read or stored leaves its message, which could
   *  otherwise never be sent. */
  function storePastedImage(
    entry: Held,
    { name, type, file }: PastedImage,
  ): void {
    const update = (change: Parameters<typeof updatePastedImage>[2]) =>
      setSurface(entry, updatePastedImage(entry.surface$.get(), name, change));
    entry.run(
      Effect.gen(function* () {
        const read = yield* Effect.promise(() => readFileAsBase64(file));
        if (!read.ok) {
          update(null);
          act(entry, {
            kind: 'reportError',
            reason: `Couldn't attach a pasted image (${type}: ${read.error.message}).`,
          });
          return;
        }
        const { base64 } = read;
        update({ preview: `data:${type};base64,${base64}` });
        const saved = yield* Effect.result(
          entry.hostRequest({
            kind: 'savePastedImage',
            fileName: name,
            base64,
          }),
        );
        presentResult(entry, saved);
        update(
          Result.isSuccess(saved) && saved.success.kind === 'savedImage'
            ? { path: saved.success.path }
            : null,
        );
      }),
    );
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
      Effect.suspend(() => Effect.result(entry.hostRequest(request))),
      (result) =>
        Effect.sync(() => applyHostOutcome(entry, request, runId, result)),
    );
    if (request.kind === 'polish') {
      if (surface.polishing.has(target)) return;
      entry.run(busyWhile(entry, 'polishing', target, exchange));
      return;
    }
    // A second Send before the host accepts the launch would start a
    // second run, so the launch claims its stream like a follow-up does.
    if (request.kind === 'launch') {
      if (surface.sending.has('launch')) return;
      entry.run(busyWhile(entry, 'sending', 'launch', exchange));
      return;
    }
    entry.run(exchange);
  }

  /** `draft` is what a follow-up sends, which its acceptance clears. */
  function runtimeRequestFor(
    entry: Held,
    request: SurfaceCommand,
    draft?: FollowUpDraft,
  ): void {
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
        ? {
            draft,
            pages: [...(entry.pagesUsed.get(request.runId) ?? [])],
          }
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
      Effect.result(entry.runtimeRequest(request)),
      answered,
    );
    entry.run(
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
    request: SurfaceCommand,
    result: Answer<Outcome>,
    submitted:
      | {
          readonly draft: FollowUpDraft | undefined;
          readonly pages: readonly (readonly [string, object])[];
        }
      | undefined,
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
    // its child starts. The launcher is again what it was before the form.
    if (
      Result.isSuccess(result) &&
      fromForm &&
      request.kind === 'request.decide'
    )
      act(entry, { kind: 'select', runId: request.runId });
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
    if (Result.isFailure(result)) return;
    if (request.kind === 'followUp.remove' && request.draft !== undefined) {
      const { runId, draft } = request;
      act(entry, {
        kind: 'draft',
        runId,
        patch: appendDraft(runDraft(entry.surface$.get(), runId), draft),
      });
    }
    if (request.kind !== 'followUp.send' || submitted === undefined) return;
    const used = entry.pagesUsed.get(request.runId);
    for (const [key, use] of submitted.pages)
      if (used?.get(key) === use) used.delete(key);
    if (
      submitted.draft !== undefined &&
      entry.surface$.get().drafts.get(request.runId) === submitted.draft
    ) {
      act(entry, {
        kind: 'draft',
        runId: request.runId,
        patch: EMPTY_DRAFT,
      });
    }
  }

  /** Send the shown message, to its run or as a new task, under the
   *  composer's own rule ({@link canSend}). A `step` the person chose goes in
   *  its place, and the draft stays as it is. */
  function submit(entry: Held, step: string | null = null): void {
    const surface = entry.surface$.get();
    const { listing: view, historyId } = entry.view$.get();
    const runId = shownRun(surface);
    if (runId !== null) {
      const run = runViewOf(view, runId);
      const draft =
        step === null
          ? runDraft(surface, runId)
          : { ...EMPTY_DRAFT, text: step };
      if (!historyId || !run || !canSend(run, draft)) return;
      const text = draft.text.trim();
      const media = [];
      for (const image of draft.images) {
        if ('digest' in image) media.push(image);
        else if (image.path !== null)
          media.push({ path: image.path, reference: image.reference });
      }
      runtimeRequestFor(
        entry,
        {
          kind: 'followUp.send',
          runId,
          target: { historyId, createdAt: run.createdAt },
          text:
            (text === '' ? '(image)' : text) +
            pagesUsed(entry.pagesUsed.get(runId)?.values() ?? []),
          ...(media.length > 0 && { media }),
        },
        draft,
      );
      return;
    }
    if (step !== null) {
      // The text and files in the form are the person's own task, not this one.
      hostRequestFor(entry, {
        kind: 'launch',
        launch: {
          ...surface.launch,
          instruction: step,
          mediaFiles: [],
          skills: [],
          chat: null,
        },
      });
      return;
    }
    if (!canSend(null, launchDraft(surface))) return;
    const launch = launchWithImages(surface);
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
        decision: proposalApproval(data, {
          ...launch,
          instruction: launch.instruction.trim(),
        }),
      });
      return;
    }
    hostRequestFor(entry, { kind: 'launch', launch });
  }

  function dispatch(entry: Held, action: SurfaceAction): void {
    // A click can reach us after a deletion but before the next paint.
    if (
      action.kind === 'select' &&
      action.target &&
      !(
        action.runId &&
        selectedRunOf(entry.view$.get(), {
          ...action.target,
          runId: action.runId,
        })
      )
    ) {
      act(entry, {
        kind: 'reportError',
        reason: 'The sending run is no longer available.',
      });
      return;
    }
    act(entry, action);
    if (
      action.kind === 'select' ||
      action.kind === 'selectNew' ||
      action.kind === 'selectOnArrival'
    )
      options.onDesktopSelect?.(entry.key);
  }

  function receiveAction(entry: Held, action: WireSurfaceAction): void {
    if (held.get(entry.key) !== entry) return;
    if (action.kind === 'submit') submit(entry);
    else if (action.kind === 'drawPage')
      entry.run(
        look(entry, action.look).pipe(
          Effect.flatMap((report) =>
            entry.hostRequest({ kind: 'pageDrawn', id: action.id, report }),
          ),
          Effect.ignore({ log: 'Warn', message: 'A drawn page was not taken' }),
        ),
      );
    else if (action.kind !== 'showSessions') dispatch(entry, action);
    // Show Sessions opens the newest session only from the New-task state,
    // and not over a run the window just started that is still on its way.
    else if (
      shownRun(entry.surface$.get()) === null &&
      entry.surface$.get().arriving === null
    ) {
      dispatch(entry, { kind: 'select', runId: action.runId });
    }
  }

  /** A page as the model asked to see it: its own drawing of a file, or the
   *  person's copy, which the script then runs in. */
  function look(entry: Held, asked: PageLook): Effect.Effect<PageReport> {
    if (asked.open === undefined) return drawPage(asked, pageSession(entry));
    const pages = [...entry.pages];
    const page = pages.findLast(
      ({ name }) => name === asked.path || name === asked.open,
    );
    if (page) return page.look(asked.script);
    return Effect.succeed({
      errors: [],
      said: [],
      onScreen: pages.map(({ name }) => name),
    });
  }

  /** The conversation `entry` shows, as a live view in it reaches it. */
  const pageSession = (entry: Held): PageSession => ({
    pages: entry.pages,
    used(page) {
      const runId = shownRun(entry.surface$.get());
      if (runId === null) return;
      const used: PagesUsed = entry.pagesUsed.get(runId) ?? new Map();
      // The page used last is named last.
      used.delete(page.key);
      entry.pagesUsed.set(runId, used.set(page.key, { page }));
    },
    run: (program) => entry.run(program),
    readFile: (path) =>
      entry
        .hostRequest({
          kind: 'workspaceFile',
          action: { kind: 'readData', path },
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new PageFileUnreadable({
                message: `${path}: ${requestErrorText(error)}`,
              }),
          ),
          Effect.flatMap((answer) =>
            answer.kind === 'data'
              ? Effect.succeed(answer.url)
              : Effect.fail(
                  new PageFileUnreadable({
                    message: `${path}: the host returned no file.`,
                  }),
                ),
          ),
        ),
    reply(text) {
      const origin = shownRun(entry.surface$.get());
      const current = draftText(entry, origin).trimEnd();
      setDraftText(entry, origin, current ? `${current}\n${text}` : text);
    },
  });

  function seen(key: string | undefined): void {
    const entry = key === undefined ? undefined : held.get(key);
    if (entry && document.hasFocus())
      act(entry, { kind: 'seen', view: entry.view$.get().listing });
  }

  return {
    runtime,
    receive(data) {
      const parsed = Schema.decodeUnknownResult(ServerEnvelopeSchema)(data);
      if (!Result.isSuccess(parsed)) {
        console.error(
          '[progress] malformed session message',
          data,
          parsed.failure,
        );
        return;
      }
      const { session, client, message } = parsed.success;
      // A late reply to an earlier opening of this project has no reader.
      const entry = held.get(session);
      if (entry?.wire?.id === client) entry.run(entry.wire.receive(message));
    },
    sync(active, ...openKeys) {
      const keys = new Set(openKeys).add(active);
      // A closed session's surface stays persisted for its next opening;
      // its graph is released now, and its next opening builds a fresh one.
      for (const [key, entry] of held) {
        if (!keys.has(key)) entry.close();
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
    listen(root, sessionOf) {
      const entryOf = (event: Event) => {
        const key = sessionOf(event);
        return key === undefined ? undefined : held.get(key);
      };
      const onRuntime = (event: CustomEvent<SurfaceCommand>) => {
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
      const onSubmit = (event: CustomEvent<string | null>) => {
        const entry = entryOf(event);
        if (entry) submit(entry, event.detail);
      };
      const onPage = (event: HTMLElementEventMap['live-view-session']) => {
        const entry = entryOf(event);
        if (entry) event.detail(pageSession(entry));
      };
      const onImage = (event: HTMLElementEventMap['project-image']) => {
        const entry = entryOf(event);
        if (entry) event.detail.show(entry.readImage(event.detail.source));
      };
      const onPaste = (event: HTMLElementEventMap['pasted-image']) => {
        const entry = entryOf(event);
        if (entry) storePastedImage(entry, event.detail);
      };
      root.addEventListener('live-view-session', onPage);
      root.addEventListener('project-image', onImage);
      root.addEventListener('pasted-image', onPaste);
      root.addEventListener('runtime-request', onRuntime);
      root.addEventListener('host-request', onHost);
      root.addEventListener('surface-action', onSurface);
      root.addEventListener('composer-submit', onSubmit);
      return () => {
        root.removeEventListener('live-view-session', onPage);
        root.removeEventListener('project-image', onImage);
        root.removeEventListener('pasted-image', onPaste);
        root.removeEventListener('runtime-request', onRuntime);
        root.removeEventListener('host-request', onHost);
        root.removeEventListener('surface-action', onSurface);
        root.removeEventListener('composer-submit', onSubmit);
      };
    },
    markSeen: seen,
    follow(shown, onChange) {
      const markSeen = () => seen(shown());
      let textFrame: number | undefined;
      notify = (entry, listingChanged, surfaceChanged) => {
        if (listingChanged) markSeen();
        if (listingChanged || surfaceChanged) {
          onChange(entry, listingChanged);
        } else if (textFrame === undefined && shown() === entry.key) {
          // A frame can wait while hidden. Read the current session on
          // paint, since the user can switch or reopen a project meanwhile.
          textFrame = requestAnimationFrame(() => {
            textFrame = undefined;
            const key = shown();
            const visible = key === undefined ? undefined : held.get(key);
            if (visible) onChange(visible, false);
          });
        }
      };
      window.addEventListener('focus', markSeen);
      return () => {
        if (textFrame !== undefined) cancelAnimationFrame(textFrame);
        notify = undefined;
        window.removeEventListener('focus', markSeen);
      };
    },
    dispose() {
      for (const entry of held.values()) entry.close();
      void runtime.dispose();
    },
  };
}
