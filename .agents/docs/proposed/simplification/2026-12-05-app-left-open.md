# The app: what the 2026-12-05 sweep left open

Date: 2026-12-05
Status: proposed

## Lean and LaTeX

The area (`packages/texra/src/tools/lean/`, `packages/texra/src/latex/`,
`packages/texra/src/utils/`, `packages/texra/src/platform/` and the toolchain
catalog `packages/texra/src/shared/constants/latexToolchain.ts`) is
near-exhausted, as the 2026-12-03 ad-hoc scan found: the Lean server is
already a scoped service over `effect/process` and the harness's JSON-RPC
connection, the pool is a `LayerMap`, the arXiv download retries on a
`Schedule` and extracts with effect's `Tar` decoder. This pass found no
large theme; what survived verification is small.

Landed, one commit each:

- Ghostscript's Windows names (item 2 of
  `2026-11-28-app-left-open.md`, first half): `toolCandidates`
  (`packages/texra/src/utils/system/binaryResolver.ts`) reads the catalog
  entries' `alternates` instead of spelling `gswin64c`/`gswin32c` again;
  the Windows candidate list is the same list in the same order.
- `runLakeCommand(workspaceRoot, args)` runs `lake` in its lane itself;
  the single-caller `executeLake` and the `LakeCommandOptions` bag are gone.
- The Lean port's `executeProjectCommand` declares
  `LeanProjectCommandError | LeanStartError` (both now in `leanTypes.ts`)
  instead of a plain `Error`, the four Lean tools declare `ToolError`, and
  the single-caller `executeLeanDiagnosticsTool` wrapper is gone.
- `criticizeCalls` (an `includes` guard over the scanner's own `indexOf`)
  is inlined into `parseCriticismAnnotations`.
- `IndentLatexResult`'s error case carries `PlatformError | ToolMissing`,
  not `unknown`.
- latexdiff's math-fragment fixes are returned without a copying spread.
- `toLeanDiagnostic` keeps the decoded LSP range instead of copying it
  field by field, and the single-caller `lspSeverityToVsCode` is gone.

Open, in the order worth taking:

1. **The Perl-script sets are a property of five catalog entries.**
   `WINDOWS_EXTENSIONLESS_PERL_TOOLS` and `TEXMF_SCRIPTS`
   (`packages/texra/src/utils/system/binaryResolver.ts:19`, `:31`) name
   `latexdiff`, `latexdiff-vc`, `latexindent`, `latexmk` and, for the
   second only, `texcount`. As a catalog field they would be stated once,
   but nobody recorded why `texcount` is not launched through Perl when an
   extensionless copy is found on Windows; that wants a Windows machine with
   TeX Live before the two sets become one field.
2. **`lean_project restart_server` and the lake commands report a failed
   start without the setup advice.** `withServer`
   (`packages/texra/src/tools/lean/direct/leanServerPool.ts:220`) turns a
   `LeanStartError` into `LeanUnavailable` with "Install elan so that `lake`
   is on PATH"; the leases in the `restart_server` branch (`:278`) and in
   `runLake` (`:230`) let the bare start error through, so the same missing
   toolchain reads differently by command. Routing them through the same
   mapping changes a tool result's text, so it is its own decision.
3. **latexdiff drops a preamble line that says "Here is"** (item 3 of the
   2026-11-28 note, unchanged): `PREAMBLE_SKIP_MARKERS`
   (`packages/texra/src/latex/latexdiff.ts:287`).
4. **"No TikZ figures found" when every figure failed** (item 4 of the
   2026-11-28 note, unchanged):
   `packages/extension/src/commands/latex/figCommands.ts:64`.
5. **`renderPrompt` on the `./plugins` entry** (item 1 of the 2026-11-28
   note): the 0.x SDK's public surface, left.

Checked and left:

- **Folding `braceBalancedMacro.ts` into `criticismParser.ts`**, its one
  reader: `2026-11-14-unified-latex-for-latex-extraction.md` proposes a
  spike that may replace the scanner wholesale, so the module waits for it.
- **`heldRoots` reads `servers.rcMap.state`**
  (`packages/texra/src/tools/lean/direct/leanServerPool.ts:101`): effect
  documents `RcMap.state` and its `State` type as stable and meant for
  inspection, and `RcMap.keys` cannot
  tell a starting server from a started one.
- **`LeanLanguageServices.inspect` answers a `Result`** where the other
  calls fail with tags: the tool renders both an empty answer and a failure
  as one error result, so the error channel would add a `catch` and remove
  nothing.
- **`describeIndent` keeps `toErrorMessage(result.error)`** rather than
  `result.error.message`: the former joins the cause chain, so the text
  would change.
- **`TeXCountStat { label }`** is the extension's quick-pick item shape.
- **The Lean programs' modules** (`packages/texra/src/tools/lean/programs/`)
  are recorded in a step and their text is model-visible.
- **`overleafClone.ts` and `overleafProject.ts`** handle a git token:
  outside this sweep.
- **The lake lane as a server semaphore** and **`TEX_TOOLS` from the
  catalog** are refused (`LEAN-lake-lane-server-semaphore` in
  `.agents/docs/refuted-candidates.json`, and the 2026-12-04
  near-exhausted note).
