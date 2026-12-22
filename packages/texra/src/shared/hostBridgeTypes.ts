/** Global key where host shells expose the webview bridge API. */
export const HOST_BRIDGE_API_KEY = '__texraHostBridgeApi';

/** Minimal host bridge surface used by frontend code. */
export interface HostBridgeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
  /**
   * The absolute path of a file dropped from the operating system, or `''`
   * for one that is not on disk. Only a host that can name it has this: the
   * desktop app does, and a VS Code webview's drops carry file URIs instead.
   */
  filePath?(file: File): string;
  /**
   * The nonce the page's content policy lets an inline script run under, for
   * a host whose page has no such script to read it from.
   */
  readonly scriptNonce?: string;
  /**
   * Whether the host's page, and so every frame in it, can connect to nothing
   * by any means. A content policy alone leaves out WebRTC and DNS lookups.
   */
  readonly offline?: true;
}

// Where every host installs its bridge (`HOST_BRIDGE_API_KEY`).
declare global {
  var __texraHostBridgeApi: HostBridgeApi | undefined;
}
