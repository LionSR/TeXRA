/**
 * The harness's built-in plugins: files and the shell, the web, memory and
 * tasks, child agents, and code mode with the agent's own context. An app lists them beside its
 * own; `harnessBuiltins` is every one with
 * no app options.
 */

// Local imports
import { CodeSandbox } from '@agent/codeSandbox/codeSandbox';
import type { MEMORY_FILE_TOOLS } from '@agent/memory/memoryLayout';
import { AgentTool } from '@agent/runtime/delegation/AgentTool';
import { ProgramTool } from '@agent/runtime/delegation/ProgramTool';
import { TaskTool } from '@agent/runtime/delegation/TaskTool';
import type { CanonicalToolDisplayName } from '@shared/tools/toolKind';
import { BashTool } from '@tools/bash';
import { ContextTool } from '@tools/codemode/ContextTool';
import { ScriptTool } from '@tools/codemode/ScriptTool';
import { SelfTool } from '@tools/codemode/SelfTool';
import { EditFileTool } from '@tools/EditTool';
import { ExecutionsTool } from '@tools/ExecutionsTool';
import { GlobTool } from '@tools/glob';
import { GrepTool } from '@tools/grep';
import { PluginManagerTool } from '@tools/PluginManagerTool';
import { definePlugin, type Plugin } from '@tools/plugins';
import { ReadFileTool } from '@tools/ReadTool';
import { ResourcesTool } from '@tools/ResourcesTool';
import { SessionsTool } from '@tools/SessionsTool';
import { WakeTool } from '@tools/WakeTool';
import { WebFetchTool } from '@tools/web/WebFetchTool';
import { WebSearchTool } from '@tools/web/WebSearchTool';
import { WriteFileTool } from '@tools/WriteTool';

const FILE_TOOLS = [
  BashTool,
  ReadFileTool,
  WriteFileTool,
  EditFileTool,
  GlobTool,
  GrepTool,
] as const;

const SCRIPT_TOOLS = [ScriptTool, SelfTool] as const;

/**
 * Compile-time guard: every canonical tool with specialized display
 * treatment is a built-in, so every list that includes the built-ins
 * registers it.
 */
type AssertNever<T extends never> = T;
type _CanonicalDisplayNamesAreBuiltIns = AssertNever<
  Exclude<
    CanonicalToolDisplayName,
    | (typeof FILE_TOOLS)[number]['definition']['name']
    | (typeof SCRIPT_TOOLS)[number]['definition']['name']
  >
>;
/** And every tool a memory note is read or written with is a file tool. */
type _MemoryToolsAreFileTools = AssertNever<
  Exclude<
    (typeof MEMORY_FILE_TOOLS)[number],
    (typeof FILE_TOOLS)[number]['definition']['name']
  >
>;

/** Files and the shell: every agent needs them. */
export const fileOps: Plugin = definePlugin({
  id: 'file-ops',
  tools: FILE_TOOLS,
});

/** The web: `web_search` and `web_fetch`. */
export const web: Plugin = definePlugin({
  id: 'web',
  tools: [WebSearchTool, WebFetchTool],
});

/** Past runs and later ones, and the run's own equipment: `executions`;
 *  `wake`, with which a run arranges to be continued at a later time;
 *  `plugin_manager`, with which it installs and enables the plugins it
 *  loads, each change approved by the person; and `resources`, which reads
 *  the time, the models, the plans' quotas and the run's spend. The last
 *  three are offered to every agent with tools. A coding agent's own chat
 *  gets `sessions`, the messaging part of `executions`. An agent's memory is no
 *  tool: its notes are files its file tools read and write
 *  (`agent/memory/memoryLayout.ts`). */
export const memoryWorkflow: Plugin = definePlugin({
  id: 'memory-workflow',
  tools: [ExecutionsTool, WakeTool, PluginManagerTool, ResourcesTool],
  externalTools: [SessionsTool],
  // A coding agent may load a tool's description only once it looks for the
  // tool, so what the tool is for is said up front. Codex shows the first
  // 250 characters or so of a server's instructions and drops the rest.
  prompt: ({ offered }) =>
    offered.includes('sessions')
      ? 'Call `sessions` to list, read or message the other chats open in TeXRA. When the user mentions another chat, session or agent, such as the chat of an agent they name, they mean one of these, not an app or browser tab.'
      : '',
  injectedWhen: {
    wake: true,
    plugin_manager: true,
    resources: true,
  },
});

/** Runs a run starts: the `subagent` tool's children, `program` for a
 *  registered program, and `task` for a new top-level run. */
export const multiAgent: Plugin = definePlugin({
  id: 'multi-agent',
  tools: [AgentTool, ProgramTool, TaskTool],
  toggle: 'on',
});

/**
 * Code mode: the `script` tool, a program that calls the run's other tools,
 * `self()`, the function a script runs this agent again with, and
 * `context`, which reads and edits the run's own model view. An agent gets
 * `script` and `context` if its configuration names them, or as every run
 * that takes injected tools does (not a script's run or a text-only
 * run). A step that offers `script`
 * sends it and the run's own tools alone, so `context` is called from a
 * script there and directly elsewhere; its session layer is the code
 * sandbox the scripts run in.
 */
export const codemode = definePlugin({
  id: 'codemode',
  tools: [...SCRIPT_TOOLS, ContextTool],
  injectedWhen: { script: true, context: true },
  sessionLayer: CodeSandbox.layer,
});

/** Every built-in, with no app options. */
export const harnessBuiltins: readonly Plugin[] = [
  fileOps,
  web,
  memoryWorkflow,
  multiAgent,
  codemode,
];
