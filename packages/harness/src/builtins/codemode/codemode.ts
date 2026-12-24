import { Layer } from 'effect';

// Local imports
import { CodeSandbox } from '@agent/codeSandbox/codeSandbox';
import type { ScriptThread } from '@agent/codeSandbox/scriptThread';
import { definePlugin, type Plugin } from '@tools/plugins';

import { ContextTool } from './ContextTool';
import { ScriptTool } from './ScriptTool';
import { SelfTool } from './SelfTool';

export const SCRIPT_TOOLS = [ScriptTool, SelfTool] as const;

/**
 * Code mode: the `script` tool, a program that calls the run's other tools,
 * `self()`, the function a script runs this agent again with, and
 * `context`, which reads and edits the run's own model view. An agent gets
 * `script` and `context` if its configuration names them, or as every run
 * that takes injected tools does (not a script's run or a text-only run). A
 * step that offers `script` sends it and the run's own tools alone, so
 * `context` is called from a script there and directly elsewhere. The
 * plugin's session layer is the code sandbox the scripts run in, on `thread`.
 */
export const codemodeOn = (thread: Layer.Layer<ScriptThread>): Plugin =>
  definePlugin({
    id: 'codemode',
    tools: [...SCRIPT_TOOLS, ContextTool],
    injected: ['script', 'context'],
    sessionLayer: CodeSandbox.layer.pipe(Layer.provide(thread)),
  });
