/**
 * The harness's built-in plugins: files and the shell, the web, memory and
 * tasks, child agents, and code mode with the agent's own context. An app lists them beside its
 * own; `harnessBuiltins` is every one with
 * no app options.
 */

// Local imports
import { workerThreads } from '@agent/codeSandbox/workerThreads';
import type { MEMORY_FILE_TOOLS } from '@agent/memory/memoryLayout';
import { AgentTool } from '@builtins/delegation/AgentTool';
import { ProgramTool } from '@builtins/delegation/ProgramTool';
import { TaskTool } from '@builtins/delegation/TaskTool';
import type { CanonicalToolDisplayName } from '@shared/tools/toolKind';
import { BashTool } from '@builtins/bash';
import { codemodeOn, type SCRIPT_TOOLS } from '@builtins/codemode/codemode';
import { EditFileTool } from '@builtins/EditTool';
import { ExecutionsTool } from '@builtins/ExecutionsTool';
import { GlobTool } from '@builtins/glob';
import { GrepTool } from '@builtins/grep';
import { PluginManagerTool } from '@builtins/PluginManagerTool';
import { definePlugin, type Plugin } from '@tools/plugins';
import { ReadFileTool } from '@builtins/ReadTool';
import { ResourcesTool } from '@builtins/ResourcesTool';
import { SessionsTool } from '@builtins/SessionsTool';
import { WakeTool } from '@builtins/WakeTool';
import { WebFetchTool } from '@builtins/web/WebFetchTool';
import { WebSearchTool } from '@builtins/web/WebSearchTool';
import { WriteFileTool } from '@builtins/WriteTool';

const FILE_TOOLS = [
  BashTool,
  ReadFileTool,
  WriteFileTool,
  EditFileTool,
  GlobTool,
  GrepTool,
] as const;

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
  injected: ['wake', 'plugin_manager', 'resources'],
});

/** Runs a run starts: the `subagent` tool's children, `program` for a
 *  registered program, and `task` for a new top-level run. */
export const multiAgent: Plugin = definePlugin({
  id: 'multi-agent',
  tools: [AgentTool, ProgramTool, TaskTool],
  toggle: 'on',
});

/** Code mode (`codemodeOn`), each script on a worker thread of its own. */
export const codemode = codemodeOn(workerThreads);

/** Every built-in, with no app options. */
export const harnessBuiltins: readonly Plugin[] = [
  fileOps,
  web,
  memoryWorkflow,
  multiAgent,
  codemode,
];
