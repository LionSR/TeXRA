# How the hosts compose the harness

Internal: for work on the harness and TeXRA's hosts. An app outside this
repository uses `@texra-ai/worldline` through `Sessions.layer`; see
[Worldline](../worldline.md) and `packages/harness/README.md`.

## One composition

`processLayer(options)` (`packages/harness/src/effect/processLayer.ts`, exported
from `/host`) builds the process services; each option is documented where
`ProcessLayerOptions` declares it. Only a composition root calls it:
`Sessions.layer` for embedders, `packages/texra/src/controllers/texraProcessLayer.ts`
for the three hosts, and the test kernel. It does two things `Sessions.layer` does
not: it installs the model transport's dispatcher as the process's global HTTP
dispatcher, and it titles every root run with one extra helper-model request.

What differs per folder is a `WorkspaceRoots`, opened with
`openNodeWorkspaceRoots` in the caller's scope and carried by each session, so one
process can hold several projects.

The Lean tools are a plugin (`packages/texra/src/tools/lean/plugin.ts`) whose server
pool starts nothing until a Lean tool runs. A composition without it offers none.

**Shutdown order**, as `openCliPlatform`
(`packages/cli/src/runtime/platform/initPlatform.ts`) keeps it: close the scope that
holds the roots and the session first, which stops the runs and the processes they
started, flushes artifacts and closes the project store; dispose the runtime after.

## When nobody can answer

Each step asks whether the attached host can answer under the session's policy
(`liveToolGates`, `packages/harness/src/agent/runtime/requests.ts`), and
`resolveStepTools` drops every tool that would ask before the model sees it. So
attaching a host mid-run, or changing the policy, takes effect at the next step, for
children too. Under Auto-approve those tools are offered and the policy approves
them. A run's own `runTools` are refused at the start instead (`ToolsRefused`).

A request lasts as long as the call waiting on it. To give up on one, stop the run.

The headless CLI starts each run with `approval: 'autoApprove'` and a host that
cannot prompt, so what the grants do not cover, such as a question or trust in a
plugin's native code, is denied
(`packages/cli/src/runtime/headless/executeCli.ts`).

## Sharp edges

- **One live layer per project store.** The store is held exclusively, so a second
  layer over the same root is refused, as a second process is.
- **One session per storage root.** `Sessions.open` returns the one already open; an
  open that asks for a different store fails with `SessionOptionsConflict`.
- **The plugin list is fixed for the process.** A switch takes effect at the next
  step; a new plugin of the embedder's own needs a new layer. Installed plugins are
  read at each step.
- **An `appState` you pass in** gets no first-install switches, so plugins that start
  off are on.
- **Failures appear when a run starts, not at startup**: an unknown model
  (`LaunchRefused`), a tool no plugin offers, a request nobody decides.
