/**
 * The harness's built-in plugins for `@texra-ai/worldline`: what a process
 * lists in `Sessions.layer({ platform, plugins, client })` beside its own.
 *
 * > **Guide:** Read [Tools, plugins and scripts](/api/plugins-and-codemode) for
 * > what each built-in registers and how the `script` (Codemode) sandbox
 * > runs.
 *
 * ### Key exports by role
 *
 * - **Every built-in**: [`harnessBuiltins`](#harnessbuiltins), each with no
 *   app options.
 * - **One by one**: [`codemode`](#codemode), [`fileOps`](#fileops), [`goal`](#goal), [`memoryWorkflow`](#memoryworkflow),
 *   [`multiAgent`](#multiagent) (the `subagent`, `program` and `task` tools), and
 *   [`web`](#web).
 *
 * A plugin or tool of your own is written with
 * [`@texra-ai/worldline/plugins`](./plugins), which imports none of these.
 */
export {
  codemode,
  fileOps,
  goal,
  harnessBuiltins,
  memoryWorkflow,
  multiAgent,
  web,
} from '@tools/builtinPlugins';
// The read-only resource query can also serve a plugin's external tools.
export { ResourcesTool } from '@tools/ResourcesTool';
