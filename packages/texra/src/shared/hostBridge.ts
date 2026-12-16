import {
  HOST_BRIDGE_API_KEY,
  type HostBridgeApi,
} from '@texra/shared/hostBridgeTypes';

/**
 * The webview hosts install their bridges before this bundle loads.
 * VS Code uses `buildWebviewHtml` in
 * `packages/extension/src/common/webview/BundledViewContentProvider.ts`.
 * Desktop installs its bridge in the preload.
 */
const installed = globalThis[HOST_BRIDGE_API_KEY];
if (!installed) {
  throw new Error(
    'TeXRA host bridge is unavailable. Webview code must run inside a TeXRA host.',
  );
}

/** Host bridge API instance for the active TeXRA webview host. */
export const hostBridge: HostBridgeApi = installed;
