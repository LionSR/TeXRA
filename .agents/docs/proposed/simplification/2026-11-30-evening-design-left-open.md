# The largest design problems: what the 2026-11-30 evening sweep left open

Date: 2026-11-30
Status: proposed

## The run program's failures

The run program's error channel was `Error`, so every caller above it
declared `Error` too and none could `catchTag` a run failure. Landed: the
opening and the loop fail with `OpeningError` and `LoopError`
(`packages/harness/src/agent/runtime/loop/runLoop.ts`), the program with
`AgentRunError` beside its preparation's error
(`packages/harness/src/agent/runtime/executeAgent.ts`), and `endRun`,
`rootRun`, the resume path, a native child's launch and wait
(`ChildWaitError`), a follow-up send, the off-row model calls and the run
helpers each with the union of what they raise. What stays `Error`, and
what would change it:

1. **One error type for a launch's three steps.** `Launch<A, E, B, C>`
   (`packages/harness/src/agent/runtime/runRegistry.ts`) gives `open`,
   `run` and `end` one `E`, so `RunRegistry.start` is typed to fail with
   the run's and the end's errors although it only ever fails with the
   opening's (or a `LaunchRefusal`): its launcher is answered once the
   opening commits. A process child's turn is the plugin-facing
   `ProcessTurn.run`, declared `Error` because a plugin's turn fails as it
   will, so `launchProcessChild` and `endProcessChild`
   (`packages/harness/src/agent/runtime/processRun.ts`) still read
   `Error` through that one `E`. Splitting it (an opening error and a run
   error) needs the registry's `leave` to answer the launcher from the
   opening's own cause rather than the fiber's exit, which it reads now so
   that a failed launch finds its id already free; carrying that cause
   from `program` to `leave` without a cast, and keeping a defect before
   the opening a defect, is a change to the registry's launch protocol, so
   it is its own change.
2. **The public ports stay `Error`.** `RunRecords` and `Session.listRuns`
   (`packages/harness/src/effect/sessionReads.ts`, `sessions.ts`), which a
   background service's session also implements; the plugin-facing
   `ChildRunsShape` and the `RunInbox` it hands out
   (`packages/harness/src/agent/runtime/ToolServices.ts`,
   `packages/harness/src/agent/followUp/ToolUseFollowUp.ts`);
   `HostPresentation`, which hosts implement; and `OtherProjects`
   (`packages/harness/src/agent/runtime/delegation/otherProjects.ts`), a
   host port. Their in-harness implementations now fail with tagged
   errors, but the declared type is what an outside implementation or a
   plugin writes against.
3. **`LiveRun.drained` answers an `Error`.** It is the run fiber's exit
   cause rendered (`ensureError(exit.cause)`), defects included, from a
   registry that holds fibers of every launch's type; it is a value a
   caller reads into a message, not an error channel.

## The app's tools and LaTeX

Origin: the part over `packages/texra/src/tools/`, `packages/texra/src/latex/`
and the tool contract they implement, on `main` at `101901c67c`. It landed:
latexdiff writes the file its caller names, so the approval preview builds
the diff's name once and `latex/latexdiff/diffFileNameManager.ts` is gone;
the arXiv id reader is a file-local function of `arxivProcessor.ts`;
`ask_user_question` no longer decodes its decided answers a second time and
`inline_comment` no longer catches a path failure to pass it through
unchanged; the Lean language-server tools map only their typed failures, so
a defect reaches `defineTool`'s crash log; `probe_environment` checks its
`tool` name in its input schema.

Open, in the order worth taking:

1. **A run offered `program` without `script` is told the programs by two
   app plugins, and of no other.** The `theory` and `lean4` plugins each
   carry the same `prompt` rule, listing their own programs when
   `program` is offered and `script` is not
   (`packages/texra/src/tools/registry.ts:245`,
   `packages/texra/src/tools/lean/plugin.ts:46`). The script tool lists
   every program through its `describe`
   (`packages/harness/src/tools/codemode/ScriptTool.ts:352`); the program
   tool has no `describe`
   (`packages/harness/src/agent/runtime/delegation/ProgramTool.ts:52`), so
   an installed plugin's programs and the agent's own (`own:<name>`) are
   named to such a run by nobody. Proposed: the program tool lists the
   programs its step can start from its own `describe`, as the script tool
   does, and both plugins' `prompt` sections go. It changes the program
   tool's description and drops two prompt sections, so it is a
   model-facing change in `agent/runtime/`, which this part stayed out of.
2. **Lean's diagnostic severity is cast, and the formatter compensates.**
   The server's `severity` decodes as any finite number
   (`packages/texra/src/tools/lean/direct/leanServer.ts:70`) and
   `lspSeverityToVsCode` (`:625`) casts the shifted value to `0 | 1 | 2 | 3`
   without a clamp, so the shared formatter keeps guards for a severity its
   type says cannot occur (`packages/texra/src/tools/diagnosticFormatting.ts:86`,
   `:116`, `:137`): an out-of-range value is counted nowhere, labelled
   `unknown`, and dropped from the grouped sections. Proposed: decode the
   severity at the boundary as the LSP's `1 | 2 | 3 | 4` (absent meaning
   error, as now) and delete the three guards and the comment that
   describes them. A server sending another value then fails the
   notification's decode instead of rendering an `unknown` row, which is
   the behavior change to decide.
3. **Two renderings of one file's diagnostics for the model.** `diagnostics`
   prints `  <line>: [<severity>] <message>` under a counts header
   (`formatMessageList`, `diagnosticFormatting.ts:110`, read at
   `packages/texra/src/tools/DiagnosticsTool.ts:120`); `lean_diagnostics`
   prints markdown sections by severity (`formatGroupedSections`, `:130`,
   read at `packages/texra/src/tools/lean/LspTools.ts:270` and `:283`).
   Each renderer has one caller. Proposed: one rendering for both, and the
   other function goes; which one is a wording decision, since it changes
   what the model reads back from one of the tools.
4. **`lean_diagnostics`, `lean_file` and `lean_inspect` answer ordinary
   failures as `errorResult` values** (`LspTools.ts:239`, `:243`, `:328`,
   `:399`, `:447`), which `packages/harness/src/tools/core/result.ts`
   reserves for a call that must keep running after a partial error
   (Loogle's per-query results are that case). Failing with a `ToolError`
   carrying the same summary gives the same result but for the message's
   trim, and lets the tool's failure mapping own every failure. Proposed
   with item 3, since both change the Lean tools' error paths.
5. **`update_config`'s allowlist restates four rows' stored keys.**
   `UPDATABLE_KEY_LIST` (`packages/texra/src/tools/setup/ConfigTools.ts:34`)
   spells `texra.bib.defaultPath` and three more, and `catalogEntry`
   (`:43`) looks each up at call time and throws an untagged `Error` when
   the list and the catalog disagree. The rows are values
   (`BIB_DEFAULT_PATH_SETTING`, `SOX_PATH_SETTING`,
   `TIKZ_INPUT_DIRECTORY_SETTING`, `MAX_IMAGE_DIMENSION_SETTING`), and
   `Settings.set` already resolves a row against the call's catalog.
   Proposed: the allowlist is the four rows, the input's literals are
   derived from them and the catalog's namespace, and the lookup and its
   throw go. The input's enum is model-facing, so the derived literals must
   come out in the same order and spelling.
6. **The Claude Code CLI plugin keeps its old id for stored toggles.**
   `id: 'claude-agent'`
   (`packages/texra/src/tools/agentCli/claudeAgentPlugin.ts:50`) is kept,
   its comment says, for persisted disabled-tool preferences, a
   compatibility 1.0 does not owe. Renaming it to the tool's name changes
   the stored plugin toggles' key and the Tools dashboard's id, so it is a
   format change for the owner.

Checked and left:

- **The seven host-capability presence checks** (`open_pdf`, both
  `diagnostics` commands, `inline_comment`, `invoke_command`,
  `send_to_terminal`, `install_vscode_extension`) re-check a member the
  tool's `hostCapability` already gated. The members are optional in their
  services' shapes, and a plugin's process layer cannot provide a service
  only on the hosts that have it, so the checks are what the types require;
  the two editor ones also cover a window detaching mid-step.
- **`compileLatex2Pdf`'s `compiler` option** has one caller that names it
  (`tikzPictures.ts`, `pdflatex` for a standalone picture). The choice
  follows from what the caller compiles, not from a fact the compiler
  holds, so it stays the caller's.
- **`texraPlugin`** wraps a plugin that `texraPlugins` wraps again; the
  module-level plugins it freezes are exported, so they must be frozen
  where they are defined, and freezing twice is a no-op.
- **The agent CLI modules** (`codexShared.ts`, `claudeAgentShared.ts`,
  `agentWorkspaceOptions.ts`) each serve one tool, but each has its own
  suite over a pure contract; folding them would trade a module for a test
  seam.
- **`texfmt.ts`** has one caller, `formatter/texFormatter.ts`, which open
  #15333 changes; fold it after that PR lands.
