# Consolidation and natives: what the 2026-12-14 audit left open

Date: 2026-12-14
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or Node provide. Three read-only
scouts swept the harness and llm, the app, and the hosts and scripts. The
open items of the 2026-12-13 note are unchanged.

Landed in the PR that adds this note, one commit each:

- **A `request.decided` row is written while its request is open by one
  owner** (`decisionRows`, `packages/harness/src/shared/session/runState.ts`).
  `decideRequest`, `decideUnder`, the grant sweep, a resume's held answers
  and `cancelRequestRows` each wrote the draft and the `decided === null`
  test themselves.
- **Owners beside a hand-written copy**: two harness messages read
  `pluralize`; a file link reads `formatLineRange`; three stat reads use
  `Option.getOrUndefined`; the chat export writes with `writeFileString`.
- **The arXiv and login-shell deadlines are `Duration` constants**, so their
  messages say "2m" and "10s" as every other timeout message does, not
  "120000 ms".
- **A desktop renderer component's scope is opened by `componentScope`**
  (`packages/desktop/src/renderer/componentScope.ts`): the editor pane and the
  file tree each wrote the scope, the defect logger, the promise runner and
  the disposal.
- **Scripts join a relative path with `/` through `posixRelative`**
  (`scripts/walkFiles.mjs`); `check-api-report.mjs` did not, so a report
  generated on Windows named its source with backslashes.
- **The CLI's Windows clipboard path is quoted with `CommandLine.quote`**,
  which also doubles the typographic single quotes PowerShell reads as
  quotes.

## Open

1. **`retryTransientFetch` and `withRequestTimeout` take `timeoutMs: number`**
   (`packages/harness/src/tools/timeouts.ts`), and each caller words its
   timeout message with `Duration.format(Duration.millis(...))` of the same
   constant (WebFetch, WebSearch, Loogle). Taking a `Duration.Input` would let
   each caller hold one `Duration`; it is a change to `retryTransientFetch`'s
   signature on the plugins entry (`withRequestTimeout` left that entry on
   2026-12-14), so it waits on a decision about that surface.
2. **Reading a string field from an untyped tool input** is written in each
   transcript and preview module (`asString` and `toStringArray` in
   `shared/transcript/toolRowSections.ts`, `stringOf` in
   `shared/transcript/scriptStage.ts`, the loops in
   `shared/tools/toolInputPreview.ts`, the id filter in
   `shared/tools/executionsDisplay.ts`). Sites differ on whether `''` counts,
   so one helper needs two forms; the executions input's `path` and `sql`
   reads could move beside `executionsAction` first.
3. **The llm package restates three harness definitions** (`envVar`,
   `PositiveIntSchema`, `CountSchema` in `packages/llm/src/`). llm sits below
   the harness, so llm would own them and the harness import them, which adds
   to llm's public entry.

## Checked and declined

- **llm's own `toErrorMessage` for the transcription loader's message**
  (`packages/llm/src/node.ts`): exact, but `check:fact-spread` counts every
  file that names `toErrorMessage` as one more place deciding it, so the
  owner's call raises the count the hand-written line does not.

- **A shared `readJson` / `writeJson` for the scripts**: the copies are
  one-line `JSON.parse(readFileSync(...))` reads in scripts that otherwise
  need only Node; a shared module adds an import per script for no shorter
  line.
- **One launched-line builder for the two agent CLIs**
  (`packages/texra/src/tools/agentCli/claudeAgent.ts`, `codex.ts`): two sites,
  and the receipt names the agent ("Claude Code") differently from the
  provider label ("Claude Code CLI"), so the shared form needs another field.
- **`formatWordList` for the app's hand-joined prose lists**
  (`ui/copy/plugins.ts`, `ui/copy/delegationApproval.ts`, the agent CLIs'
  model lists): each would gain "and", a copy change for its owner.
- **The node-pty `spawn-helper` repairs** (`packages/desktop/src/main/desktopPtyHost.ts`,
  `packages/cli/scripts/nodePtySpawnHelper.mjs`): an install-time repair runs
  once instead of at every launch, which needs a packaged and a dev run to
  confirm.
- **The hand-multiplied periods** (`3 * 24 * 60 * 60 * 1000` and the like):
  each is added to or compared with a `Clock` reading in milliseconds, where a
  `Duration` would only be converted back.
