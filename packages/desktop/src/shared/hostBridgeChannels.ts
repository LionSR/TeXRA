/** The `desktop:*` commands: renderer to main, and back. */
export const ELECTRON_WEBVIEW_MESSAGE_CHANNEL = 'texra:webview-message';
export const ELECTRON_WEBVIEW_PUSH_CHANNEL = 'texra:webview-push';

/** The session protocol's own pair: `rpc` messages in their session envelope,
 *  to main and back. */
export const ELECTRON_SESSION_MESSAGE_CHANNEL = 'texra:session-message';
export const ELECTRON_SESSION_PUSH_CHANNEL = 'texra:session-push';

/** The renderer's argument that carries the content policy's script nonce
 *  from main to the preload. */
export const SCRIPT_NONCE_ARGUMENT = '--texra-script-nonce=';

/** Global key where the preload exposes the session channel to the renderer. */
export const SESSION_WIRE_API_KEY = '__texraDesktopSessionWire';

/** The preload delivers pushes in order, including ones sent before the
 *  renderer connected. Each channel has one listener. */
interface PushChannel {
  onMessage(listener: (message: unknown) => void): void;
}

export interface DesktopPushesApi extends PushChannel {
  /** The main process's `process.platform`. */
  readonly platform: string;
}

/** The renderer's end of the session channel: a pipe, no decoding. */
export interface SessionWireApi extends PushChannel {
  post(message: unknown): void;
}

/** Global key where the preload exposes the shell's push channel. */
export const DESKTOP_PUSHES_API_KEY = '__texraDesktopPushes';

// What the preload exposes on the page's global (`contextBridge`).
declare global {
  var __texraDesktopSessionWire: SessionWireApi | undefined;
  var __texraDesktopPushes: DesktopPushesApi | undefined;
}

/** The preload's session channel, as the renderer finds it. */
export function resolveSessionWire(): SessionWireApi {
  const api = globalThis[SESSION_WIRE_API_KEY];
  if (!api) throw new Error('The desktop session channel is unavailable.');
  return api;
}

/** The preload's push channel, as the shell finds it. */
export function resolveDesktopPushes(): DesktopPushesApi {
  const api = globalThis[DESKTOP_PUSHES_API_KEY];
  if (!api) throw new Error('The desktop push channel is unavailable.');
  return api;
}
