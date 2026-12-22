import {
  contextBridge,
  ipcRenderer,
  webUtils,
  type IpcRendererEvent,
} from 'electron';

import {
  HOST_BRIDGE_API_KEY,
  type HostBridgeApi,
} from '@texra/shared/hostBridgeTypes.js';

import {
  DESKTOP_PUSHES_API_KEY,
  type DesktopPushesApi,
  ELECTRON_SESSION_MESSAGE_CHANNEL,
  ELECTRON_SESSION_PUSH_CHANNEL,
  ELECTRON_WEBVIEW_MESSAGE_CHANNEL,
  ELECTRON_WEBVIEW_PUSH_CHANNEL,
  SCRIPT_NONCE_ARGUMENT,
  SESSION_WIRE_API_KEY,
  type SessionWireApi,
} from '../shared/hostBridgeChannels.js';

// The preload runs in the page's window; this Node-typed build has no DOM
// library, so the binding names the members it uses.
const rendererWindow: {
  addEventListener?: (
    type: 'unload',
    listener: () => void,
    options?: { once?: boolean },
  ) => void;
} = globalThis;

/** Main can send before the page evaluates. Buffer only until the renderer
 *  registers its listener, then forward just the payload across the bridge. */
function receiveFromMain(
  channel:
    | typeof ELECTRON_WEBVIEW_PUSH_CHANNEL
    | typeof ELECTRON_SESSION_PUSH_CHANNEL,
): DesktopPushesApi['onMessage'] {
  const held: unknown[] = [];
  let listener: (message: unknown) => void = (message) => held.push(message);
  const handler = (_event: IpcRendererEvent, message: unknown) =>
    listener(message);
  ipcRenderer.on(channel, handler);
  rendererWindow.addEventListener?.(
    'unload',
    () => ipcRenderer.off(channel, handler),
    { once: true },
  );
  return (next) => {
    listener = next;
    for (const message of held.splice(0)) next(message);
  };
}

let state: unknown;
contextBridge.exposeInMainWorld(HOST_BRIDGE_API_KEY, {
  postMessage: (message) =>
    ipcRenderer.send(ELECTRON_WEBVIEW_MESSAGE_CHANNEL, message),
  getState: () => state,
  setState: (nextState) => {
    state = nextState;
  },
  filePath: (file) => webUtils.getPathForFile(file),
  scriptNonce: process.argv
    .find((argument) => argument.startsWith(SCRIPT_NONCE_ARGUMENT))
    ?.slice(SCRIPT_NONCE_ARGUMENT.length),
  // `Connection-Allowlist`, set in the main process.
  offline: true,
} satisfies HostBridgeApi);
contextBridge.exposeInMainWorld(DESKTOP_PUSHES_API_KEY, {
  platform: process.platform,
  onMessage: receiveFromMain(ELECTRON_WEBVIEW_PUSH_CHANNEL),
} satisfies DesktopPushesApi);

contextBridge.exposeInMainWorld(SESSION_WIRE_API_KEY, {
  post: (message) =>
    ipcRenderer.send(ELECTRON_SESSION_MESSAGE_CHANNEL, message),
  onMessage: receiveFromMain(ELECTRON_SESSION_PUSH_CHANNEL),
} satisfies SessionWireApi);
