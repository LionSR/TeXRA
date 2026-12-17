/**
 * The events a shell component dispatches. Three carry one case of the
 * record they change, unchanged, as their `detail`: a `SurfaceCommand` for
 * the session runtime, a `HostCommand` for a host capability, and a
 * `SurfaceAction` for the surface the root owns. The fourth, `submit`, is
 * the composer's Send: the surfaces resolve what it sends (a follow-up to
 * the selected stream, or a launch), so the button and the run accelerator
 * share one decision. `SessionSurfaces.listen` installs one listener per
 * event on a root; nothing translates in between, and a harness that
 * assigns fixtures simply ignores them.
 */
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

const SESSION_UI_EVENT = {
  runtime: 'runtime-request',
  host: 'host-request',
  surface: 'surface-action',
  submit: 'composer-submit',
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
};

declare global {
  interface HTMLElementEventMap {
    'runtime-request': CustomEvent<SurfaceCommand>;
    'host-request': CustomEvent<HostCommand>;
    'surface-action': CustomEvent<SurfaceAction>;
    'composer-submit': CustomEvent<undefined>;
  }
}
