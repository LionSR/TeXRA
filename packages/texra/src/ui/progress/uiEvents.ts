/**
 * The events a shell component dispatches. Three carry one case of the
 * record they change, unchanged, as their `detail`: a `SurfaceCommand` for
 * the session runtime, a `HostCommand` for a host capability, and a
 * `SurfaceAction` for the surface the root owns. The fourth, `submit`, is
 * the composer's Send: the surfaces resolve what it sends (a follow-up to
 * the selected stream, or a launch), so the button and the run accelerator
 * share one decision. The fifth, `image`, is a picture a message names by
 * its path or content address asking for its bytes: its `show` receives the
 * picture's state, which changes when the host answers. The sixth, `paste`,
 * is an image pasted into a message, to be read and stored: the surfaces do
 * it, since the composer may be gone by then. `SessionSurfaces.listen` installs one
 * listener per event on a root; nothing translates in between, and a harness
 * that assigns fixtures simply ignores them.
 */
import type { Signal } from '@lit-labs/signals';

import type { StoredMedia } from '@texra-ai/worldline/schemas';
import type { HostCommand } from '@texra/shared/session/hostRequest';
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
  readonly show: (image: Signal.State<ProjectImage>) => void;
}

/** An image pasted into a message, which already holds it by `name`. */
export interface PastedImage {
  readonly name: string;
  readonly type: string;
  readonly file: File;
}

const SESSION_UI_EVENT = {
  runtime: 'runtime-request',
  host: 'host-request',
  surface: 'surface-action',
  submit: 'composer-submit',
  image: 'project-image',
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
  host: (detail: HostCommand) => uiEvent(SESSION_UI_EVENT.host, detail),
  surface: (detail: SurfaceAction) => uiEvent(SESSION_UI_EVENT.surface, detail),
  submit: () => uiEvent(SESSION_UI_EVENT.submit, undefined),
  image: (detail: ProjectImageRequest) =>
    uiEvent(SESSION_UI_EVENT.image, detail),
  paste: (detail: PastedImage) => uiEvent(SESSION_UI_EVENT.paste, detail),
};

declare global {
  interface HTMLElementEventMap {
    'runtime-request': CustomEvent<SurfaceCommand>;
    'host-request': CustomEvent<HostCommand>;
    'surface-action': CustomEvent<SurfaceAction>;
    'composer-submit': CustomEvent<undefined>;
    'project-image': CustomEvent<ProjectImageRequest>;
    'pasted-image': CustomEvent<PastedImage>;
  }
}
