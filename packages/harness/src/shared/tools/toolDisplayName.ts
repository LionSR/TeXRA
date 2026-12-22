/**
 * Tool-name normalization and display labels, shared by every host that
 * renders individual tool calls.
 *
 * A tool name reaches a renderer in three shapes: the canonical registry name
 * (`bash`), a provider-namespaced name from a delegated sub-agent
 * (`claude:Edit`), and an MCP tool's name: the harness's own
 * (`mcp__<server>__<tool>`) or the one a plugin reports for an external
 * agent's MCP call (`mcp:<server>/<tool>`, built by `buildMcpToolName`).
 * This browser-safe module is the single source of truth for both halves: the canonical lookup key and the
 * label a user sees.
 */
import { AGENT_TOOL_NAME } from '@shared/schemas';

/** Friendly labels for tool names that shouldn't be shown verbatim, keyed by
 *  normalized name. */
const TOOL_LABEL = new Map<string, string>([[AGENT_TOOL_NAME, 'Agent']]);

const MCP_PREFIX = 'mcp:';
/** What separates the parts of a harness MCP tool's name, which no server
 *  name contains: `mcp__<server>__<tool>`. */
export const MCP_NAME_SEPARATOR = '__';
/** Every harness MCP tool's name starts with this, then `<server>__<tool>`. */
export const MCP_TOOL_PREFIX = `mcp${MCP_NAME_SEPARATOR}`;
/** Function-name contract every provider accepts. */
export const MAX_TOOL_NAME_LENGTH = 64;
/** The hash a tool name cut to fit ends in, after a `_`. */
export const TOOL_NAME_HASH_LENGTH = 12;
/** The longest server name whose tools keep `mcp__<server>__` when a long
 *  name is cut to fit, so they still parse as that server's. */
export const MCP_SERVER_NAME_MAX_LENGTH =
  MAX_TOOL_NAME_LENGTH -
  TOOL_NAME_HASH_LENGTH -
  1 -
  MCP_TOOL_PREFIX.length -
  MCP_NAME_SEPARATOR.length;

/** Whether a declared MCP name is a server's wildcard, `mcp__<server>__*`:
 *  every tool the server lists. */
export const isMcpServerWildcard = (name: string): boolean =>
  name.endsWith(`${MCP_NAME_SEPARATOR}*`);

/** The server and tool of a harness MCP tool's name (or of a
 *  `mcp__<server>__*` wildcard), split at the first separator after the
 *  prefix, or `undefined` for any other tool name. */
function splitMcpToolName(
  name: string,
): { readonly server: string; readonly tool: string } | undefined {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return undefined;
  const separator = name.indexOf(MCP_NAME_SEPARATOR, MCP_TOOL_PREFIX.length);
  return separator > MCP_TOOL_PREFIX.length
    ? {
        server: name.slice(MCP_TOOL_PREFIX.length, separator),
        tool: name.slice(separator + MCP_NAME_SEPARATOR.length),
      }
    : undefined;
}

/** The server an MCP tool name (or `mcp__<server>__*` wildcard) names, or
 *  `undefined` for any other tool name. */
export const mcpServerOfToolName = (name: string): string | undefined =>
  splitMcpToolName(name)?.server;

/** The `<server>/<tool>` an MCP tool's name carries, in either shape (the
 *  harness's under a sub-agent's `claude:` prefix too), or null for any
 *  other tool. */
function mcpServerTool(toolName: string): string | null {
  if (toolName.startsWith(MCP_PREFIX)) return toolName.slice(MCP_PREFIX.length);
  const split = splitMcpToolName(toolName.slice(toolName.lastIndexOf(':') + 1));
  return split === undefined ? null : `${split.server}/${split.tool}`;
}

/** True for an MCP tool call: the harness's `mcp__<server>__<tool>` or an
 *  external agent's `mcp:<server>/<tool>`. */
export function isMcpToolName(toolName: string): boolean {
  return mcpServerTool(toolName) !== null;
}

/** Build the `mcp:<server>/<tool>` wire name for an MCP tool call. Single
 *  source of the `mcp:` contract so a plugin reporting an external agent's
 *  MCP call and the recognition/display side here can't drift: if the producer used its own literal, a drift would silently make
 *  `isMcpToolName` return false for every MCP call and names would render
 *  verbatim. */
export function buildMcpToolName(server: string, tool: string): string {
  return `${MCP_PREFIX}${server}/${tool}`;
}

/** Drop provider/handler and MCP namespaces: `claude:Edit` -> `Edit`,
 *  `mcp:terminal/bash` -> `bash`. Case is preserved for display. The `/` cut
 *  is deliberate MCP `server/tool` unwrapping, not general path splitting; no
 *  registry tool name contains a bare `/`. */
function lastNameSegment(toolName: string): string {
  const cut = Math.max(toolName.lastIndexOf(':'), toolName.lastIndexOf('/'));
  return cut >= 0 ? toolName.slice(cut + 1) : toolName;
}

/** Canonical lookup key for a tool name: namespaces stripped, lowercased.
 *  Every name-keyed display rule (`toolDisplayKind`,
 *  `deriveToolInputPreview`, icon and label maps) keys off this, so a
 *  namespaced name from a delegated sub-agent gets the same treatment as the
 *  registry name it wraps. */
export function normalizeToolName(toolName: string): string {
  return lastNameSegment(toolName).toLowerCase();
}

/** Label for a tool row header. MCP calls keep their `server/tool`
 *  provenance; everything else shows its friendly label, or the namespace
 *  stripped name when it has none. */
export function displayToolName(toolName: string): string {
  const mcp = mcpServerTool(toolName);
  if (mcp !== null) return `MCP ${mcp}`;
  const segment = lastNameSegment(toolName);
  const label = TOOL_LABEL.get(segment.toLowerCase()) ?? segment;
  return label || 'tool';
}
