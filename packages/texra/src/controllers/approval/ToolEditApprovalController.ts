/**
 * Host-neutral tool-edit preview controller.
 *
 * Every window reads the same proposal from the session. A read-only
 * view can display it directly. An editor gets its own pair of files the
 * first time it asks for them. Edits stay local to the window until the
 * user approves. Only a change to the proposal travels with that decision.
 * The session accepts one decision and rejects any later answer.
 * A host owns its diff view, including how to read an editor's buffer
 * and where to keep edits that the session did not apply.
 *
 * Each request's preview lives in a scope of its own, closed when the view
 * drops the request or the window goes. Closing it interrupts what the user
 * started on it (a LaTeX preview stops its subprocess), waits for a host
 * build still reading the staged files and for an approval still on its
 * way, and then removes them. A request that ended without the proposed
 * side as the user left it here (another window or the terminal answered
 * it, a session approval or a stop decided it) leaves that text with the
 * host, which keeps it where the user can reach it and says so; a copy the
 * user never changed just goes. A window that goes while the request still
 * waits takes its edits with it.
 */
import { Cause, Effect, Fiber, Ref, Scope, Semaphore } from 'effect';

import {
  type OutcomeOf,
  type Session,
  type WorkspaceRoots,
} from '@texra-ai/worldline';
import { followPendingRequests } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  toErrorMessage,
  type PendingRequest,
  type RunId,
  type ToolEditContent,
  type ToolEditRequest,
  type RuntimeCommand,
} from '@texra-ai/worldline/schemas';
import { HostFailed, type Dialogs } from '@texra/hosts/uiHosts';
import { isLatexFile } from '@texra/shared/latexFileTypes';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import {
  previewLatex,
  type BuildDisplayFn,
  type LatexPreviewEntry,
  type PreviewServices,
} from '@texra/controllers/approval/latexPreview';
import {
  type ApprovalTempFiles,
  stageApprovalFiles,
} from '@texra/controllers/approval/tempFileManager';
import { type HostCommandFailure } from '@texra/controllers/session/hostCallFailure';

const CHANNEL = 'ToolEditApproval';

type PreviewCall<A> = Effect.Effect<A, HostCommandFailure, PreviewServices>;
/** An approval's session bypass, sent with its `request.decide`. */
type Grant = Extract<HostCommand, { kind: 'toolEdit' }>['grant'];

/** What a tool edit's prompt shows: the session's preview of the edit, or
 *  why there is none. No surface stands an empty diff in for a missing
 *  preview: the user would approve a write they never saw. */
export type ToolEditPreviewRead =
  | { readonly kind: 'preview'; readonly content: ToolEditContent }
  | { readonly kind: 'unavailable'; readonly reason: string };

/**
 * Read a pending tool edit's preview from the session holding it, as every
 * surface does before it shows the prompt. A session that does not send it
 * and one that holds none are the same answer for the prompt: no diff, with
 * the reason, logged here once.
 */
export function readToolEditPreview(
  session: {
    readonly request: (
      request: Extract<RuntimeCommand, { kind: 'request.preview' }>,
    ) => Effect.Effect<OutcomeOf<'request.preview'>, Error>;
  },
  runId: RunId,
  requestId: string,
): Effect.Effect<ToolEditPreviewRead> {
  const unavailable = (reason: string) =>
    Effect.logWarning(`No preview of tool edit ${requestId}: ${reason}`).pipe(
      withLogChannel(CHANNEL),
      Effect.andThen(
        Effect.succeed<ToolEditPreviewRead>({ kind: 'unavailable', reason }),
      ),
    );
  return session.request({ kind: 'request.preview', runId, requestId }).pipe(
    Effect.flatMap(({ preview }) =>
      preview === null
        ? unavailable('no preview is available for this edit')
        : Effect.succeed<ToolEditPreviewRead>({
            kind: 'preview',
            content: preview,
          }),
    ),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : unavailable(`could not load preview (${toErrorMessage(cause)})`),
    ),
  );
}

type PendingToolEdit = PendingRequest & {
  readonly payload: {
    readonly kind: 'toolEdit';
    readonly data: ToolEditRequest;
  };
};

const isToolEdit = (request: PendingRequest): request is PendingToolEdit =>
  request.payload.kind === 'toolEdit';

/**
 * Follow the pending tool edits `session` lists, until interrupted: read
 * each one's preview once, and keep what `show` puts up with it until the
 * view drops the request, however it was decided. `show` runs in a scope of
 * the request's own, which closes then and releases what it holds.
 */
export const followToolEditPreviews = <R>(
  session: Pick<Session, 'request'> & {
    readonly view: Pick<Session['view'], 'listings'>;
  },
  show: (
    pending: PendingToolEdit,
    read: ToolEditPreviewRead,
  ) => Effect.Effect<void, never, R>,
): Effect.Effect<void, never, Exclude<R, Scope.Scope>> =>
  Effect.scoped(
    followPendingRequests(session.view, (pending) =>
      isToolEdit(pending)
        ? readToolEditPreview(session, pending.runId, pending.requestId).pipe(
            Effect.flatMap((read) => show(pending, read)),
          )
        : undefined,
    ),
  );

/** A pending tool edit with the content of both sides. */
type ToolEditPreviewRequest = ToolEditRequest &
  ToolEditContent & { readonly requestId: string };

/** The proposal is complete in memory. An editor that needs file paths
 *  asks for the pair once and can return to it until this request closes. */
interface ToolEditPreview {
  readonly request: ToolEditPreviewRequest;
  readonly staged: Effect.Effect<ApprovalTempFiles | undefined>;
  readonly stage: PreviewCall<ApprovalTempFiles>;
}

/** A window's diff views and editors for pending tool edits. */
export interface ToolEditApprovalHost {
  /** Open the host's diff view, or bring it back after the user closed it. */
  showDiff(preview: ToolEditPreview): PreviewCall<void>;
  /** Open the proposed copy in the host's plain file viewer. */
  openProposed(proposedPath: string): PreviewCall<void>;
  /** Proposed content including edits the user made in the host's view. */
  readProposedContent(proposedPath: string): PreviewCall<string>;
  /**
   * Close the view and remove any staged copies. When
   * the request ended without the proposed content as the user left it
   * here, that content is `unapplied`: the host keeps it where the user can
   * still reach it, and says through `warn` (logged and shown) that it was
   * not applied and where it is.
   */
  close(
    request: ToolEditPreviewRequest,
    staged: ApprovalTempFiles | undefined,
    unapplied: string | undefined,
    warn: (message: string) => Effect.Effect<void>,
  ): PreviewCall<void>;
  /** The host's build display, which the LaTeX preview programs yield. */
  readonly openBuildDisplay: BuildDisplayFn;
}

interface ToolEditApprovalControllerOptions {
  host: ToolEditApprovalHost;
  /** The window's notices, which the controller logs before it shows. */
  notify: Dialogs['notify'];
  /** Whether the user works in this window now: only that window opens a
   *  new request's diff on its own. */
  focused(): boolean;
  /** The session whose requests this window shows: here, or the service's. */
  session: Pick<Session, 'request' | 'view'>;
  /** The window's roots, which the LaTeX previews' temp files go under. */
  roots: WorkspaceRoots;
}

const BOM = '\uFEFF';

/**
 * Return a replacement only when the editor changed the proposal.
 * Editors can translate line endings and omit a leading BOM. An empty
 * buffer means the user erased the file, except when the proposal
 * contained only a BOM.
 */
function editedContent(
  host: ToolEditApprovalHost,
  proposedPath: string,
  proposal: string,
) {
  return host.readProposedContent(proposedPath).pipe(
    Effect.map((text) => {
      const content = text.replaceAll('\r\n', '\n');
      const edited =
        proposal.startsWith(BOM) &&
        !content.startsWith(BOM) &&
        (content !== '' || proposal === BOM)
          ? BOM + content
          : content;
      return edited === proposal.replaceAll('\r\n', '\n') ? undefined : edited;
    }),
  );
}

/** One staged request, for its scope's life. */
interface StagedPreview extends LatexPreviewEntry {
  readonly pending: PendingRequest;
  readonly preview: ToolEditPreview;
  readonly scope: Scope.Scope;
  /** Whether the session recorded this window's approval, which carried
   *  the proposed content as the user left it here. */
  readonly applied: Ref.Ref<boolean>;
}

export class ToolEditApprovalController {
  /** The requests staged in this window, each held by its scope. */
  private readonly staged = new Map<string, StagedPreview>();

  private readonly options: ToolEditApprovalControllerOptions;
  constructor(options: ToolEditApprovalControllerOptions) {
    this.options = options;
  }

  /** Stage every pending tool edit the session lists, until interrupted. */
  get follow(): Effect.Effect<void, never, PreviewServices> {
    return followToolEditPreviews(this.options.session, (pending, read) =>
      this.stage(pending, read).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : this.report(cause),
        ),
      ),
    );
  }

  handleAction(
    payload: Pick<
      Extract<HostCommand, { kind: 'toolEdit' }>,
      'requestId' | 'action' | 'grant'
    >,
  ): Effect.Effect<void, never, PreviewServices> {
    return Effect.suspend(() => {
      const entry = this.staged.get(payload.requestId);
      if (entry === undefined) {
        // Nothing staged here: an approval decides from the payload, which
        // applies the proposal.
        if (payload.action !== 'approve') return Effect.void;
        const pending = this.options.session.view
          .current()
          .listing.requests.find((r) => r.requestId === payload.requestId);
        return pending === undefined
          ? Effect.void
          : this.decide(pending, payload.grant).pipe(
              Effect.catch((e) => this.report(e)),
            );
      }
      const action = (): PreviewCall<void> => {
        switch (payload.action) {
          case 'approve':
            return this.approve(entry, payload.grant);
          case 'openDiff':
            return Effect.uninterruptible(
              this.options.host.showDiff(entry.preview),
            );
          case 'previewProposed':
          case 'showLatexdiff':
            if (
              payload.action === 'previewProposed' &&
              !isLatexFile(entry.preview.request.path)
            ) {
              return Effect.uninterruptible(
                entry.preview.stage.pipe(
                  Effect.flatMap(({ proposedPath }) =>
                    this.options.host.openProposed(proposedPath),
                  ),
                ),
              );
            }
            return previewLatex(
              entry,
              payload.action,
              this.buildDisplayFor(entry),
            );
        }
      };
      const program = Effect.suspend(action).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause) ? Effect.void : this.report(cause),
        ),
      );
      // In the request's scope: the scope's close interrupts it and waits.
      // An approval runs to its answer, which the close then reads: the
      // view can drop the request (this approval recorded, or another
      // window's) before the answer comes back.
      return Effect.forkIn(
        payload.action === 'approve'
          ? Effect.uninterruptible(program)
          : program,
        entry.scope,
      ).pipe(Effect.asVoid);
    });
  }

  /** Stage one request in its scope and show it when this window is
   *  focused; the scope's close removes it. */
  private stage(
    pending: PendingToolEdit,
    read: ToolEditPreviewRead,
  ): Effect.Effect<void, HostCommandFailure, PreviewServices | Scope.Scope> {
    const { host, roots, notify, focused } = this.options;
    const { requestId } = pending;
    return Effect.gen({ self: this }, function* () {
      if (read.kind === 'unavailable') {
        // The card still answers from its payload; there is no diff to show.
        // `readToolEditPreview` has logged the reason.
        yield* notify(
          'error',
          `No diff of the edit to ${pending.payload.data.relativePath}: ${read.reason}.`,
        );
        return;
      }
      const content = read.content;
      const scope = yield* Scope.Scope;
      const applied = yield* Ref.make(false);
      // The LaTeX previews' temp files go with this child scope. Forked
      // first, it closes last: after the previews and the builds that read
      // those files have stopped, and after the view's close, even when
      // that fails, as it can at window teardown.
      const files = yield* Scope.fork(scope);
      const request = { ...pending.payload.data, ...content, requestId };
      const opening = yield* Semaphore.make(1);
      let copies: ApprovalTempFiles | undefined;
      const preview: ToolEditPreview = {
        request,
        staged: Effect.sync(() => copies),
        // Simultaneous opens share the same files. A failed write leaves
        // nothing published, so the next open can try again.
        stage: opening.withPermit(
          Effect.gen(function* () {
            return (copies ??= yield* stageApprovalFiles(request));
          }),
        ),
      };
      yield* Effect.addFinalizer(() =>
        Effect.gen({ self: this }, function* () {
          const staged = yield* preview.staged;
          const unapplied =
            staged &&
            (yield* this.unapplied(
              pending,
              staged.proposedPath,
              request.proposedContent,
              applied,
            ));
          yield* host.close(request, staged, unapplied, (message) =>
            this.tell('warning', message),
          );
        }).pipe(Effect.catch((error) => this.report(error))),
      );
      const entry: StagedPreview = {
        pending,
        scope,
        preview,
        applied,
        roots,
        files,
        operation: yield* Semaphore.make(1),
        onError: (message) => this.tell('error', message),
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => this.staged.set(requestId, entry)),
        () => Effect.sync(() => this.staged.delete(requestId)),
      );
      if (focused())
        yield* Effect.uninterruptible(host.showDiff(preview)).pipe(
          Effect.catch((error) => this.report(error)),
        );
    });
  }

  /** The session already holds the proposal. Only send a replacement when
   *  this window has an edited copy, including an intentionally empty one. */
  private approve(entry: StagedPreview, grant?: Grant): PreviewCall<void> {
    return Effect.gen({ self: this }, function* () {
      const proposed = entry.preview.request.proposedContent;
      const staged = yield* entry.preview.staged;
      const content = staged
        ? yield* editedContent(this.options.host, staged.proposedPath, proposed)
        : undefined;
      yield* this.decide(entry.pending, grant, content);
      yield* Ref.set(entry.applied, true);
    });
  }

  /**
   * The proposed content as the user left it in this window, when its
   * request ended without it: the session recorded no approval from here,
   * and the user changed the proposal. None while the view still lists the
   * request, which is this window going; its edits go with it. A copy that
   * cannot be read may hold the user's edits, so the read fails the release
   * before its dispose: the staged files stay, and the report names where.
   */
  private unapplied(
    pending: PendingToolEdit,
    proposedPath: string,
    proposal: string,
    applied: Ref.Ref<boolean>,
  ): PreviewCall<string | undefined> {
    return Effect.gen({ self: this }, function* () {
      if (yield* Ref.get(applied)) return undefined;
      const listed = this.options.session.view
        .current()
        .listing.requests.some(
          (r) => r.runId === pending.runId && r.requestId === pending.requestId,
        );
      if (listed) return undefined;
      return yield* editedContent(
        this.options.host,
        proposedPath,
        proposal,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new HostFailed({
              member: 'readProposedContent',
              message: `${toErrorMessage(cause)} The proposed ${pending.payload.data.path} as you left it is kept at ${proposedPath}.`,
              cause,
            }),
        ),
      );
    }).pipe(Effect.withSpan('ToolEditApprovalController.unapplied'));
  }

  private decide(
    pending: PendingRequest,
    grant?: Grant,
    content?: string,
  ): Effect.Effect<void, HostCommandFailure> {
    const { runId, requestId } = pending;
    return this.options.session
      .request({
        kind: 'request.decide',
        runId,
        requestId,
        decision: {
          action: 'approve',
          ...(content !== undefined && { edit: { kind: 'toolEdit', content } }),
        },
        grant,
      })
      .pipe(Effect.asVoid);
  }

  /** The display program the LaTeX previews get for one entry: the host's
   *  build runs to its end, in the request's scope, so its close waits for
   *  it rather than delete the files it reads. */
  private buildDisplayFor(entry: StagedPreview): BuildDisplayFn {
    return (location) =>
      Effect.forkIn(
        Effect.uninterruptible(this.options.host.openBuildDisplay(location)),
        entry.scope,
      ).pipe(Effect.flatMap(Fiber.join));
  }

  private report(failure: unknown): Effect.Effect<void> {
    return this.tell('error', toErrorMessage(failure));
  }

  /** Log a notice and show it: every host's log holds what its window
   *  said about a tool edit. */
  private tell(level: 'error' | 'warning', message: string) {
    return (
      level === 'error' ? Effect.logError(message) : Effect.logWarning(message)
    ).pipe(
      withLogChannel(CHANNEL),
      Effect.andThen(this.options.notify(level, message)),
    );
  }
}
