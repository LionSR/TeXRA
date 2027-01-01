/**
 * The events a shell component dispatches. Three carry one case of the
 * record they change, unchanged, as their `detail`: a `SurfaceCommand` for
 * the session runtime, a `HostCommand` for a host capability, and a
 * `SurfaceAction` for the surface the root owns. The fourth, `submit`, is
 * the composer's Send: the surfaces resolve what it sends (a follow-up to
 * the selected stream, or a launch), so the button and the run accelerator
 * share one decision. Its detail is the next step the person chose, sent in
 * place of the draft, or null. The fifth, `image`, is a picture a message names by
 * its path or content address asking for its bytes: its `show` receives the
 * picture's state, which changes when the host answers. The sixth, `paste`,
 * is an image pasted into a message, to be read and stored: the surfaces do
 * it, since the composer may be gone by then. The seventh, `page`, is a live
 * view asking for the conversation it is drawn in. `SessionSurfaces.listen` installs one
 * listener per event on a root; nothing translates in between, and a harness
 * that assigns fixtures simply ignores them.
 */
import type { Signal } from '@lit-labs/signals';
import type { Effect } from 'effect';

import type { RunId, StoredMedia } from '@texra-ai/worldline/schemas';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type {
  PageFileUnreadable,
  PageReport,
} from '@texra/shared/session/livePage';
import type {
  SurfaceAction,
  SurfaceCommand,
} from '@texra/shared/session/surface';

type TaskCommand = Extract<SurfaceCommand, { kind: 'run.stop' | 'run.delete' }>;
/** The task a row was rendered for. */
type ListedTask = {
  readonly id: TaskCommand['runId'];
  readonly createdAt: TaskCommand['createdAt'];
};

/** A picture of the project as a surface holds it: still being read
 *  (`null`), an address an `<img>` draws, or why it cannot be shown. */
export type ProjectImage =
  | null
  | { readonly url: string }
  | { readonly error: string };

export type ProjectImageSource = string | StoredMedia;

interface ProjectImageRequest {
  /** A project path, or stored media whose digest addresses its bytes. */
  readonly source: ProjectImageSource;
  /** The task whose text names it, which its container adds as it
   *  passes: a relative path is from the directory that task works in. */
  runId?: RunId;
  readonly show: (image: Signal.State<ProjectImage>) => void;
}

/** An image pasted into a message, which already holds it by `name`. */
export interface PastedImage {
  readonly name: string;
  readonly type: string;
  readonly file: File;
}

/** A live view, as the conversation it is drawn in knows it. */
export interface ShownPage {
  /** Its file's path or its text, the same each time it is drawn. */
  readonly key: string;
  /** Its file's path, or the title of a page written in the answer. */
  readonly name: string;
  /** The state it last gave `tell`, as JSON on one line. */
  readonly state: string | undefined;
  readonly look: (script: string) => Effect.Effect<PageReport>;
}

/** What a live view asks of the conversation it is drawn in. */
export interface PageSession {
  /** The pages on the person's screen, which each view keeps itself in. */
  readonly pages: Set<ShownPage>;
  /** The person used `page`, which their next message says. */
  readonly used: (page: ShownPage) => void;
  readonly run: (program: Effect.Effect<void>) => void;
  /** A file of the project, by its path in it, as a `data:` address. */
  readonly readFile: (
    path: string,
  ) => Effect.Effect<string, PageFileUnreadable>;
  /** Put `text` in the message box, for the person to edit and send. */
  readonly reply: (text: string) => void;
  /** Send `text` as the person's next message. Their draft stays. */
  readonly send: (text: string) => void;
  /** The person points at `what` in `page`, which their next message says;
   *  undefined once they point at nothing in it. */
  readonly point: (page: ShownPage, what: string | undefined) => void;
}

const SESSION_UI_EVENT = {
  runtime: 'runtime-request',
  host: 'host-request',
  surface: 'surface-action',
  submit: 'composer-submit',
  image: 'project-image',
  page: 'live-view-session',
  paste: 'pasted-image',
} as const;

function uiEvent<T>(type: string, detail: T): CustomEvent<T> {
  return new CustomEvent(type, { detail, bubbles: true, composed: true });
}

export const SessionUiEvents = {
  runtime: (detail: SurfaceCommand) =>
    uiEvent(SESSION_UI_EVENT.runtime, detail),
  /** Stop the task a row shows, as its user. */
  stopTask: ({ id, createdAt }: ListedTask) =>
    uiEvent<SurfaceCommand>(SESSION_UI_EVENT.runtime, {
      kind: 'run.stop',
      runId: id,
      createdAt,
      reason: 'user',
    }),
  /** Delete the task a row shows. */
  deleteTask: ({ id, createdAt }: ListedTask) =>
    uiEvent<SurfaceCommand>(SESSION_UI_EVENT.runtime, {
      kind: 'run.delete',
      runId: id,
      createdAt,
    }),
  /** Open the task `runId` names. */
  openTask: (runId: TaskCommand['runId']) =>
    uiEvent<SurfaceAction>(SESSION_UI_EVENT.surface, { kind: 'select', runId }),
  host: (detail: HostCommand) => uiEvent(SESSION_UI_EVENT.host, detail),
  surface: (detail: SurfaceAction) => uiEvent(SESSION_UI_EVENT.surface, detail),
  submit: (step: string | null = null) =>
    uiEvent(SESSION_UI_EVENT.submit, step),
  image: (detail: ProjectImageRequest) =>
    uiEvent(SESSION_UI_EVENT.image, detail),
  page: (connect: (session: PageSession) => void) =>
    uiEvent(SESSION_UI_EVENT.page, connect),
  paste: (detail: PastedImage) => uiEvent(SESSION_UI_EVENT.paste, detail),
};

declare global {
  interface HTMLElementEventMap {
    'runtime-request': CustomEvent<SurfaceCommand>;
    'host-request': CustomEvent<HostCommand>;
    'surface-action': CustomEvent<SurfaceAction>;
    'composer-submit': CustomEvent<string | null>;
    'project-image': CustomEvent<ProjectImageRequest>;
    'live-view-session': CustomEvent<(session: PageSession) => void>;
    'pasted-image': CustomEvent<PastedImage>;
  }
}
