# How the hosts compose the harness

Internal. An app outside this repository uses the published package
`@texra-ai/worldline`; its documentation is
[Worldline](../worldline.md) and `packages/harness/README.md`. This note is for
work on the harness and TeXRA's hosts: the composition behind
`Sessions.layer`, and how a session with nobody to ask behaves. Modules named
here are internal, and none is a stable contract.

## The composition behind `Sessions.layer`

`Sessions.layer` is `processLayer`'s composition for an embedder.
`processLayer(options)` (`packages/harness/src/effect/processLayer.ts`,
exported from `/host`) is what TeXRA's hosts build their runtime over. Its
options (`ProcessLayerOptions`, declared beside it):

- `storageRoot` and `settings` (the settings catalog the state stores key
  rows under);
- `plugins`, validated once by `toolTable` (`PluginsRefused` on a defect);
- `secrets`, the credential store and the subscription accounts over it
  (`Secrets.layer`, or `Secrets.announcing` for a store that announces its
  writes);
- `appState`, the global store; absent, the one under the storage root,
  seeded with the first-install tool switches (`seedDisabledToolDefaults` in
  `packages/harness/src/tools/toolAvailability.ts`). A store handed in is
  left as it is;
- `skills`, the skill sources, served beneath every session as
  `HostSkillSources`;
- `usageLog` and `minimumLogLevel`, absent for an embedder: no usage is
  reported, and the embedder's own logger, level and tracer decide where the
  harness's lines go;
- `workspace`, a single-project host's folder, whose `.env` its reads see.

It requires the Node filesystem, path and child-process spawner
(`nodePlatformServices` from `/node`). Two things `processLayer` adds that
`Sessions.layer` does not: it installs the model transport's dispatcher as
the process's global HTTP dispatcher, and it titles every root run with one
extra helper-model request (`LabelsRootRuns`,
`packages/harness/src/agent/runtime/sessionDescription.ts`), counted in the
run's usage.

Per-workspace services are a `WorkspaceRoots` (`@platform/workspaceRoots`)
carried by each session, so one process can hold sessions over several
folders. A host opens one with `openNodeWorkspaceRoots` (from `/node`;
`packages/harness/src/platform/defaults/nodeHost.ts`), which resolves the
storage path, picks the config provider and opens the project's state store
in the caller's scope. `Sessions.open(roots, options)` opens the session of
`roots`, or returns the one already open over that storage root;
`options.persistent` keeps its history in the root's SQLite store. Only a
composition root calls `processLayer`: `packages/texra/src/controllers/texraProcessLayer.ts`,
`Sessions.layer` and the test kernel's `src/test-kernel/support/testKernel.ts`.

### How TeXRA's hosts compose it

The CLI (`packages/cli/src/runtime/platform/cliProcessRuntime.ts`), the
desktop main process (`packages/desktop/src/main/platform/index.ts`) and the
extension (`packages/extension/src/extension.ts`) all build one
`ManagedRuntime` over `texraProcessLayer`, which fixes TeXRA's choices around
`processLayer`: its settings catalog, `texraPlugins(...)` (the five built-ins
with TeXRA's write filter, plus TeXRA's own), skill sources over the bundled
resources and `.texra/`, one `FileSecrets` store under the storage root, the
resources root (`ResourcesRoot`, beneath every session), the usage log, and the window table the
editor tools read (`HostWindows`). A host checks its resources path first
(`checkResourcesPath`, which refuses one with no bundled `plugins/`
directory).

The Lean tools are one of those plugins, not a runtime requirement:
`lean4` (`packages/texra/src/tools/lean/plugin.ts`) brings the `lake env lean
--server` pool as its process layer (`directLeanLanguageServices`,
`packages/texra/src/tools/lean/direct/leanServerPool.ts`), which spawns
nothing until a Lean tool runs and stops with the runtime. A composition
without it offers no Lean tools.

The CLI shows the shutdown order a long-lived embedder should keep
(`openCliPlatform` in `packages/cli/src/runtime/platform/initPlatform.ts`):
it opens the workspace roots and, lazily and once, the session in one scope
of its own; leaving closes that scope first (the session stops and finishes
its runs, killing agent-spawned processes with them, and flushes its
artifacts; then the project's state store closes) and disposes the runtime
after. `holdSignals` (`packages/cli/src/runtime/platform/processSignals.ts`)
is the one place it listens for a signal.

## When nobody can answer

The withholding is decided per step, not per start: each step applies the
session's approval policy to whether the attached host can answer
(`liveToolGates` in `packages/harness/src/agent/runtime/requests.ts`), and
`resolveStepTools` (`packages/harness/src/agent/runtime/agentToolResolution.ts`)
drops every tool that asks approval (`requiresApproval`, or a `guard.command`:
`asksApproval`) before the model sees it. So a host attached mid-run, or a
policy change, reaches the next step's offer, and a delegated child, which
runs on its parent's session, gets the same answer. A run's own `runTools`
are not withheld at a step: one that asks approval is refused at the start
instead (`ToolsRefused`, above). Under the `yolo` policy the gated tools are
offered even to a session nobody answers, and the policy approves them.

A request goes with the call waiting on it: a run that stops, or a process
that exits, leaves none behind, and after a restart the call asks again
only if it runs again (one waiting for its approval before its body started
is reported to the model as not started; one waiting inside its body settles
with its outcome unknown). Stopping a run
(`session.request({ kind: 'run.stop', runId, reason })`) is the cancellation
path, not a substitute for answering a run that should continue.

Inside the repository, a host's presentation adapter is a `HostInteractions`
(`packages/harness/src/agent/runtime/HostInteractions.ts`): events,
notices, PDFs, the edit preview a durable payload cannot carry. No method on
it returns a decision; its `approvalPromptsUnavailable` field is how an
internal host that attaches no handler says whether its surface can prompt.
The headless CLI prompts nobody: it starts each run with `approval:
'autoApprove'` and attaches a host that cannot prompt, so what the grants
do not cover (a question, trusting a plugin's native code) is denied
(`packages/cli/src/runtime/headless/executeCli.ts`).

## What degrades gracefully

- **No `skills`:** discovery finds nothing (`packages/harness/src/skills/runtimeSkills.ts`).
  Given sources, the bundled tier reads the resources tree's `skills/` and
  each listed plugin's `plugins/<id>/skills`, a missing directory reading as
  none (`packages/harness/src/skills/skillSources.ts`).
- **An `appState` handed to `processLayer`:** no first-install switches are
  written, so a plugin whose switch starts off is on. More tools, not fewer.
- **Lean without `lake`:** the `lean4` probe reports the plugin as needing
  setup, and a step offers none of its tools, programs or prompt section
  (the probe's result is read by `resolveStepTools`).

## Known sharp edges

1. **The process runtime is once per process.** A second live build of the
   layer that opens a root the first holds is refused at open, as a second
   process is: the project store is held exclusively.
2. **One session per storage root.** `Sessions.open` returns the session
   already open over the same root, built from what its first opener
   supplied; a later open asking for a different store fails with
   `SessionOptionsConflict`.
3. **The plugin list is fixed for the process.** Switching a plugin off
   withdraws its tools, programs and prompt section at a run's next step;
   adding a plugin of the embedder's own needs a new layer. Installed
   plugins (Claude Code and Codex layouts under the storage root) are read
   afresh at each step.
4. **Failures cluster at run time, not startup.** An unknown model is a
   `LaunchRefused` at the start; a tool a run names that no plugin offers
   fails the run before its first model call; a request nobody decides
   waits until something does. None of these fails at bootstrap.
