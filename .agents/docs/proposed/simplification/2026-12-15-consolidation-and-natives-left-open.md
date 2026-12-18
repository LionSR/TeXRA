# Duplicated logic and hand-written natives: open items

Date: 2026-12-15
Status: proposed

Origin: the scheduled audit for duplicated logic and for hand-written
versions of what the standard library, Effect, Node or the test runner
provide. It ran on most days from 2026-11-21 to 2026-12-15 and wrote one
note per run. This note replaces those daily notes, whose text is in git
history. Every item below was checked against the tree on 2026-12-15; the
items about the validation scripts and the canned validation model went with
that code (#15549). The 2026-12-17 run took the inline `toErrorMessage` in
llm and moved the CLI's sign-out lines to the checked list. The 2026-12-18
run took item 4 and the harness half of item 18, and added item 19.

## Open

### Needs a run or a check, no decision

1. **Reading a string field from an untyped tool input is written in each
   transcript and preview module**: `asString` and `toStringArray` in
   `packages/harness/src/shared/transcript/toolRowSections.ts`, `stringOf`
   in `packages/harness/src/shared/transcript/scriptStage.ts`, the inline
   `typeof` reads in `packages/harness/src/shared/tools/toolInputPreview.ts`
   and the id filter in
   `packages/harness/src/shared/tools/executionsDisplay.ts`. The sites
   differ on whether `''` counts, so one helper needs two forms. A first
   step that stands alone: the executions input's `path` and `sql` reads
   move beside `executionsAction`.
2. **`TuiApprovalRetry.vitest.ts` captures stderr inside one test**
   (`src/test-kernel/cli/TuiApprovalRetry.vitest.ts`), with its own
   `spyOnStreamWrite` call. `useCapturedStdio`
   (`src/test-kernel/cli/fixtures/streamWriteSpy.ts`) would capture for
   every test of a suite that mounts Ink, so the swap wants the TUI's own
   check.
3. **The VSIX file name is decided three times**: the `build:fast` script
   of `packages/extension/package.json`, `scripts/verify-vsix-contents.mjs`
   and the "Locate built VSIX" step of `.github/workflows/release.yml`. The
   script can write the path to `$GITHUB_OUTPUT`, as
   `scripts/release-version.mjs` does, and the workflow step goes. Only a
   release run confirms it.

4. **"Cache only a success" was written three times.** Landed 2026-12-18:
   `cachedOnSuccess` (`packages/harness/src/utils/core/cachedOnSuccess.ts`)
   is read by the sandbox's compiled module, the MCP revision key and a run
   handle's result. The desktop editor pane
   (`packages/desktop/src/renderer/editorPane.ts`) writes the same rule for
   its Monaco load; sharing it needs the helper on a public entry, for one
   caller.

### Needs a decision: model access and subscriptions

5. **The Codex rate-limit answer is turned into usage windows in the
   harness** (`askCodex`,
   `packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`), beside
   `usageWindow` and `CHATGPT_WINDOWS` in
   `packages/llm/src/providers/planUsage.ts`, which build the same windows
   from a reply's headers. Moving the mapping to llm adds an export to its
   entry. The Codex path also drops a negative reset time, which
   `usageWindow` does not, so the two rules have to be made one first.
6. **"The subscription pays" is decided in two layers**: `subscriptionOn`
   inside `readModelSettings` (`packages/harness/src/model/modelSettings.ts`)
   and `subscriptionOn` in
   `packages/texra/src/shared/model/subscriptionAuthStatus.ts`. They differ
   only for a session that cannot be read, which the harness counts as on
   and the app never sees. One exported predicate would do for both; it is
   a new name on the harness's public surface.
7. **`claude_code` declares no call card, icon or terminal output**
   (`packages/texra/src/tools/agentCli/claudeAgentPlugin.ts`), where `codex`
   and `antigravity` declare all three and share `agentCliCallCard`
   (`packages/texra/src/tools/agentCli/agentCliShared.ts`). If that is an
   omission, `agentCliTool` can own the card for all three. It changes how a
   Claude Code call renders, so it is the owner's call.
8. **The llm package restates three harness definitions**: `envVar`
   (`packages/llm/src/providers/credentials.ts` and
   `packages/harness/src/utils/system/envFlags.ts`), and `PositiveIntSchema`
   and `CountSchema` (`packages/llm/src/protocol.ts`, against
   `PositiveIntSchema` and `NonNegativeIntSchema` in
   `packages/harness/src/shared/schemas/nonNegativeInt.ts`). llm sits below
   the harness, so llm would own them and the harness import them. That
   adds three names to llm's public entry for one-expression definitions,
   and the harness exports its `envVar` on `/node`, which would become a
   re-export. Earlier runs declined it for that cost; it stays open as a
   decision about llm's surface.
9. **The Responses continuation check passes the continuation's own origin
   to `coveredPrefix`** (`responseInput`,
   `packages/llm/src/api/openaiResponsesLower.ts`), which makes that
   function's origin test always true, and then repeats the test itself
   with `sameModelOrigin`. Google passes the binding's origin
   (`packages/llm/src/api/googleInteractions.ts`). Passing the binding's
   origin here changes what the prefix fingerprint hashes, from the stored
   origin to the binding's, and `sameModelOrigin` compares only part of
   `deployment`: if a binding ever differs from the stored origin in a field
   that comparison ignores, a continuation accepted today would be
   rejected. It needs a decision on whether the two are equal field for
   field, and a live Responses run.
10. **Each codec normalizes an input part's media type its own way**
    (`packages/llm/src/api/anthropicMessages.ts`,
    `packages/llm/src/api/googleInteractions.ts`,
    `packages/llm/src/api/openaiResponsesCodec.ts`,
    `packages/llm/src/api/openaiResponsesLower.ts` and `takesImageType` in
    `packages/llm/src/protocol.ts`): lowercased in some, parameters dropped
    in one, compared exactly for a PDF in another. The harness sends
    lowercase types without parameters, so nothing is wrong today. One
    normalizer on the part schema changes what the public schema accepts,
    which is the decision.

### Needs a decision: hosts and the app

11. **"Report a failure, pass an interrupt" is written per host.**
    `reportingFailure`
    (`packages/extension/src/frontend/ui/errorHandlingUtils.ts`) is the
    extension's owner; `reported` in
    `packages/desktop/src/main/desktopWindowHost.ts`, the `reported` binding
    in `packages/texra/src/controllers/settingsView/settingsHostBindings.ts`
    and `finish` in
    `packages/texra/src/controllers/settingsView/settingsViewBody.ts`
    restate it. Some answer an interrupt-only cause with `Effect.void` and
    some raise the interrupt again, so one owner in the app needs that
    decided first. About ten more `catchCause` sites catch the same way with
    a handler of their own. `Effect.catchCauseIf` is not the replacement: it
    keeps the caught error in the error channel, where each site promises
    `never`, and it would propagate an inner fiber's interruption that the
    `Effect.void` sites swallow.
12. **"Emit once on subscribing if the window has focus" is written by each
    GUI host** (`packages/extension/src/progressView/ProgressViewProvider.ts`,
    `packages/desktop/src/main/desktopProjectBindings.ts`) against the
    `focus.gained` contract in
    `packages/texra/src/controllers/session/openGuiWindow.ts`. Moving it
    into `openGuiWindow` is one change with the desktop reporting focus
    twice on subscribe, which the evening design audit holds open; take
    both together.
13. **The settings view opens a file in an editor its own way.**
    `showDocument` in
    `packages/extension/src/settingsView/SettingsViewProvider.ts` calls
    `showTextDocument` beside `openFileInEditor`
    (`packages/extension/src/frontend/vscode/vscodeEditor.ts`). The owner
    shows an editor that is already visible in its own column, where the
    copy opens in the active one, and its failure reads differently; both
    want a yes first. The tool-edit approval's `openProposed` shows an
    in-memory copy, not a file, and is not part of this.
14. **`defaultNodeStorageRoot`**
    (`packages/texra/src/platform/defaults/nodeStorage.ts`) calls
    `os.homedir()` bare, the last caller outside `readHomeDirectory`
    (`packages/harness/src/utils/system/platformPaths.ts`), and
    `os.homedir()` can throw. What the storage root is where no home
    resolves is a product decision.
15. **xterm's font size is read two ways.** The desktop terminal pane
    (`packages/desktop/src/renderer/terminalPane.ts`) reads the body's
    computed size, fallback 14; the progress view's terminal output
    (`packages/texra/src/ui/progress/components/TerminalOutput.ts`) reads
    `--wa-editor-font-size`, fallback 12. Both take the font family from
    `resolveXtermTheme` (`packages/texra/src/ui/wa/xtermTheme.ts`); the size
    could join it once one source is chosen.
16. **The background service compares `ifCurrent` as JSON text** (the
    `state.set` handler in `packages/texra/src/controllers/server/service.ts`).
    Two equal values whose keys were written in a different order read as
    changed. `isDeepStrictEqual` ignores key order but tells
    `{ a: undefined }` from `{}`, which the JSON text does not. Decide which
    of the two a stored value can hold before switching.

### Needs a decision: what a model reads

17. **The programs a `program` call starts are listed by two plugin
    prompts.** `packages/texra/src/tools/registry.ts` (theory) and
    `packages/texra/src/tools/lean/plugin.ts` each write the same sentence
    over their own table for a run offered `program` without `script`. The
    harness already hands every tool's `describe` the programs and the
    offered names, and the program tool
    (`packages/harness/src/agent/runtime/delegation/ProgramTool.ts`) has no
    `describe`. Moving the list there deletes both prompts and also lists
    installed and own programs. It also removes the program tool from the
    tools the script tool's description declares, since `describedAtFreeze`
    (`packages/harness/src/agent/runtime/loop/step.ts`) leaves out every
    tool that describes itself. The change is that filter and two prompts,
    to review as the resolved prompt.
18. **Strings are ordered by two rules.** Listings sort with `localeCompare`
    (locale- and ICU-dependent) in some places and `Order.String` (code
    units) in others. A run's workspace files
    (`packages/harness/src/agent/storage/runWorkspaceFiles.ts`), its
    generated files
    (`packages/harness/src/tools/executions/runGeneratedFiles.ts`), the
    glob tool and the skill listing use `localeCompare`, and
    `RunWorkspaceFilesSchema`
    (`packages/harness/src/shared/schemas/runRecords.ts`) sorts the paths a
    record stores with it, so their stored order differs by machine.
    Code-unit order is the same on every machine; locale order reads better
    to a person.
    Landed 2026-12-18 for the harness: the stored record, a run's two file
    listings, the glob tool's tie break, the skill listing (which also
    decides which of two same-named skills in one tier wins) and the run
    order's id tie break use code-unit order. Still on `localeCompare`, all
    read by a person: `sortedPaths`
    (`packages/texra/src/common/files/workspaceFileListing.ts`), the Lean
    server summary (`packages/texra/src/tools/lean/leanServerInfo.ts`), the
    terminal's model rows
    (`packages/cli/src/runtime/models/enabledModels.ts`) and the signed-in
    accounts (`packages/llm/src/oauth/SubscriptionOAuthCoordinator.ts`).
    Whether those stay in locale order is the remaining decision.
19. **The PATH value of an environment with two spellings is read three
    ways.** `toWindowsCommand`
    (`packages/harness/src/utils/system/windowsCommandLine.ts`) looks a
    command up on the first spelling it finds; `serverOwnPath`
    (`packages/harness/src/common/plugins/mcpServers.ts`) and
    `withExtendedPath` (`packages/harness/src/utils/system/platformPaths.ts`)
    take the last, "the override the caller meant". They differ only for an
    environment that holds both `Path` and `PATH`, which `machineGit`
    (`packages/harness/src/utils/system/git.ts`) can pass on Windows. One
    reader beside `isPathName` is three lines; which spelling a Windows
    child itself reads when handed both has to be checked on Windows first.

## Checked and left

### Harness and llm

- **`causeChain` in the harness and in `packages/llm/src/api/verdict.ts`**:
  llm cannot import the harness, and the llm walk follows `cause` only,
  where the harness's also enters `AggregateError`s.
- **One `stringField` / `numberField` for
  `packages/llm/src/api/failureReply.ts` and
  `packages/llm/src/providers/planUsage.ts`**: the plan-usage readers take
  several keys, trim and accept numeric strings; the failure reader takes
  one key and finite numbers only.
- **`failureReply.ts`'s comparison on `isDeepStrictEqual`**: it differs on
  prototypes, `undefined` fields and `toJSON`. The same holds for
  `stableStringify(a) !== stableStringify(b)` in
  `packages/harness/src/agent/runtime/run/recordedRequest.ts` and
  `packages/harness/src/agent/storage/runLifecycle.ts`.
- **The first-in-first-out memo of `packages/llm/src/api/uploadCache.ts` on
  Effect `Cache`**: the call site is synchronous.
- **`Stream.fromAsyncIterable` for `sdkStream`**
  (`packages/llm/src/api/transport.ts`): `sdkStream` aborts the request
  before the iterator's `return()` and turns a rejected `return()` into a
  defect; Effect's swallows it.
- **The empty-key checks of `anthropicMessages.ts` and
  `googleInteractions.ts` moved into `fixedKey`**: credential code, left to
  its owner.
- **`loopbackLogin`'s port list** (`packages/llm/src/oauth/loopbackLogin.ts`)
  and **`Schema.is` for the `instanceof` guards in
  `packages/llm/src/oauth/deviceAuthorization.ts`**: llm cannot import the
  harness's helper, and neither site gets shorter.
- **`Cause.hasInterruptsOnly` for `isInterruption`**
  (`packages/harness/src/platform/processRuntime.ts`): that one also reads
  a `Cause.Done` failure as an interruption.
- **`makeTempFileScoped` for the image resize**
  (`packages/harness/src/utils/files/mediaConversion.ts`): its release dies
  on a removal failure, where `removeBestEffort` logs a warning.
- **`firstSentence` in `packages/harness/src/tools/codemode/declarations.ts`
  and `packages/texra/src/ui/copy/delegationApproval.ts`**: one stops at a
  newline for a doc comment, the other collapses whitespace for a card and
  must stay browser-safe; sharing it exports an internal helper for four
  lines.
- **`Record.isEmptyRecord` and `Record.filter` over a struct with optional
  keys** (`packages/harness/src/agent/runtime/loop/rows.ts`, the Anthropic
  usage counters): a type with optional keys is not assignable to
  `ReadonlyRecord`.
- **`Predicate.isObject` in
  `packages/harness/src/agent/runtime/delegation/agentChild.ts`**: it
  narrows to an index signature over `unknown`, which the spread that
  follows does not accept.
- **`Array.partition` for a pair of opposite `filter` calls**, including
  `splitMediaFiles` (`packages/texra/src/controllers/session/taskFiles.ts`):
  in Effect 4 it takes a function returning a `Result`, so the call is no
  shorter than the loop.
- **`Num.sumAll`, `Array.countBy` and `Arr.union` for the remaining
  `reduce`, counting and `[...new Set([...a, ...b])]` sites**: each rewrite
  is the same length.
- **`Set.prototype.difference` and `union`** at the
  `.filter((x) => !set.has(x))` sites: not in the ES2024 library the
  `tsconfig.json` names.
- **`includes` then `push` as a `Set`**
  (`packages/harness/src/shared/session/runRowReads.ts`,
  `packages/harness/src/common/plugins/hookProtocol.ts`, `extendEnvPath`):
  each list holds a handful of items and keeps its order.
- **`appendHead` in `packages/harness/src/logger/logSink.ts` and
  `packages/harness/src/logger/effectDiagnostics.ts`**, and
  **`formatResultCount` in the logger**: `logger/` is the bottom layer and
  imports nothing in the harness.
- **`getBasename` in `packages/harness/src/utils/files/mimeUtils.ts`**: it
  returns `to` for `/path/to/`, where the extension lookup needs the empty
  name.
- **`toLines` in `packages/harness/src/tools/unifiedDiff.ts` on
  `splitContentLines`**: the first keeps `\r`, so diffs of CRLF files would
  change.
- **`getPathSegments` in `runTargetFromPath`**
  (`packages/harness/src/shared/tools/executionsDisplay.ts`): it also trims
  and converts backslashes, which changes what the display labels.
- **`Sha256Schema` for the MCP revision key**
  (`packages/harness/src/common/plugins/mcpServers.ts`): the same pattern,
  but the key is random bytes, not a digest.
- **A `Map` built from `flatMap` in `listRunWorkspaceFiles`**
  (`packages/harness/src/agent/storage/runWorkspaceFiles.ts`): no shorter.
- **A shared `{ size, mtimeMs }` stamp for
  `packages/harness/src/common/plugins/pluginHooks.ts` and
  `packages/harness/src/common/plugins/pluginDigest.ts`**, and
  **`Number.clamp` in `packages/harness/src/agent/runtime/run/compaction.ts`**:
  two callers of a two-line expression, and one site.
- **`formatResultCount` in `packages/harness/src/tools/EditTool.ts`**: it
  uses the plural noun a second time without its count.
- **`safeParseJson`
  (`packages/harness/src/common/parsing/safeParseJson.ts`) onto
  `Schema.fromJsonString(Schema.Unknown)`**: its failure says only
  "Expected a valid JSON string", and the hook protocol's warning quotes
  the parse error.
- **`sleepUntil` in `packages/harness/src/agent/followUp/FollowUpReader.ts`**:
  Effect has no sleep until an instant; re-reading the clock after each
  sleep is the behavior.
- **`Effect.ignore({ log })` in place of `logFailure`
  (`packages/harness/src/logger/effectLog.ts`), or `logFailure` in place of
  the inline catch-and-warn sites**: one logs the cause as text and the
  other attaches it as `data`, and the inline sites word the error into
  their message, so each swap changes what the progress view shows.
- **A shared `{ message: ensureError(cause).message, cause }` builder or
  field set for the tagged errors**: the same length at each site, and llm
  cannot import the harness.
- **Millisecond constants and hand-multiplied periods
  (`3 * 24 * 60 * 60 * 1000`) as `Duration` values**: each is added to or
  compared with a `Clock` reading in milliseconds, where a `Duration` would
  only be converted back.
- **A helper for "the run has saved steps"**
  (`packages/harness/src/shared/session/runActions.ts`): two of the three
  sites are one predicate and its negation; the third reads the two fields
  separately.
- **One `builtIn:` specifier builder**: an export for three template
  literals.

- **`SchemaGetter.forbiddenEncoding` for llm's six
  `SchemaGetter.forbidden(() => 'decode-only')`** (the wire schemas under
  `packages/llm/src/api/`, `packages/llm/src/providers/planUsage.ts` and
  the two OAuth providers): the same length, and the issue text changes.
- **`history.slice(previous.length)` for the `Array.from` over the added
  messages** (`packages/llm/src/api/turnInput.ts`): the history is the
  caller's array, read by index on purpose; `slice` would call a method the
  caller's object can replace.
- **One path field for the read, edit and write tools**
  (`packages/harness/src/tools/ReadTool.ts`,
  `packages/harness/src/tools/EditTool.ts`,
  `packages/harness/src/tools/WriteTool.ts`): the same schema and
  description today, but each is that tool's own input a model reads; the
  agent SDK note already declined a shared described string for path
  fields.

### The app and its UI

- **`signedInAccount` for the hand-written `active?.signedIn` tests**: they
  hold llm's session status, not the app's, so the helper's parameter would
  widen for no shorter line.
- **One reader of an `HttpClientError`'s status for the two in
  `planQuotas.ts`**: a file-local helper as long as the two reads.
- **One launched-line builder for the agent CLIs**
  (`packages/texra/src/tools/agentCli/claudeAgent.ts`,
  `packages/texra/src/tools/agentCli/codex.ts`): two sites, and the receipt
  names the agent differently from the provider label, so the shared form
  needs another field.
- **`formatWordList` for the hand-joined prose lists in
  `packages/texra/src/ui/copy/`** and the agent CLIs' model lists: each
  would gain "and", a copy change for its owner. The linked install-guide
  names in `DependencyBanner` stay hand-joined because each name is its own
  button.
- **A `replaceAllUntilStable` for the three "replace until nothing changes"
  loops** (`packages/texra/src/controllers/session/draftPolish.ts`,
  `packages/texra/src/latex/latexdiff.ts`,
  `packages/texra/src/ui/markdown/latexPlaceholders.ts`): one takes a
  replacer function and two a string, separate overloads of `replaceAll`,
  so the shared function is as long as the loops.
- **`Map.groupBy` for the folder loop in
  `packages/texra/src/controllers/onboarding/agentHistoryProjects.ts`**:
  the loop filters, groups and sums in one pass.
- **`getFileStem` for `path.basename(x, path.extname(x))`** in
  `packages/texra/src/latex/texTools.ts` and
  `packages/texra/src/housekeeping/artifactFiles.ts`: dotfiles and Windows
  separators come out differently.
- **`languageForPath.ts` reading the extension with `hasExtension`**
  (`packages/texra/src/ui/highlighting/languageForPath.ts`): the local code
  reads `.bashrc` as extension `bashrc`; the shared helper reads none.
- **`normalizeLineEndings` in
  `packages/texra/src/controllers/approval/ToolEditApprovalController.ts`**:
  it also turns a lone CR into LF, and that text is compared with the
  editor's.
- **`writeFileIfUnchanged` onto `writeFileAtomic`**: the harness documents
  `writeFileAtomic` as not for workspace files; it fsyncs and stages under
  a visible name a LaTeX watcher would see.
- **`relativeWithin` in `packages/texra/src/tools/OpenPdfTool.ts`**: the
  app would need it on `@texra-ai/worldline/node`; one site does not earn a
  public name.
- **`offeredMembers(object)` for the `Object.entries(…).flatMap` reads**
  (`packages/texra/src/tools/editorHost.ts`,
  `packages/texra/src/tools/registry.ts`): two callers of one expression.
- **Passing `isFileTableExhausted`
  (`packages/texra/src/tools/lean/direct/leanServerPool.ts`) to
  `Effect.catchIf` without the lambda**: a predicate over `unknown` widens
  the error type the handler and every later `catchTag` see.
- **`formatError(prefix, error)` for the app's
  `${prefix}: ${toErrorMessage(e)}` sites**: `formatError` cuts at 500
  graphemes.
- **`truncatedHexId` for the app's `hash('sha256', …)` calls**
  (`packages/texra/src/controllers/server/protocol.ts`,
  `packages/texra/src/controllers/server/discovery.ts`): a one-line harness
  wrapper on a public entry is not a gain.
- **`'Set API key'` from `INSTRUCTION_ACTION_BUTTON_LABELS`** at the
  session banner and the key list's tooltip: the lookup is longer than the
  two words, and the texts are three controls' labels that happen to match.
- **`captionSmDeclarations` and `captionDeclarations` merged**: two
  declarations for one interpolation, no shorter.
- **One filter-field keydown handler for
  `packages/texra/src/ui/progress/components/ModelPicker.ts` and
  `packages/desktop/src/renderer/desktopCommandPalette.ts`**: the parts are
  already shared (`isCommitEnter`, `listMoveOfKey`, `nextListIndex`); what
  is left differs in how each commits and on an empty list.
- **A `CustomEvent` builder for the dispatch sites, `classMap` for four
  class ternaries, `slugify` against `settingsRowId`**: each site has its
  own name, detail and options, and none gets shorter.
- **One `AbortController` or `AbortSignal` for the listeners in
  `packages/texra/src/ui/progress/sessionSurfaces.ts` and the renderers**:
  lint keeps `new AbortController()` to one file, and with one or two
  listeners a site a controller removes nothing.
- **A shared longest-backtick-run for the chat export's fenced block and
  the terminal's code span**: one expression at two sites.

### The hosts

- **One sign-out lines function for the CLI's `logout` command and the
  chat's `/logout`**
  (`packages/cli/src/commands/_helpers/subscriptionAuthCommand.ts`,
  `packages/cli/src/chat/tui/commands/handlers/loginCommands.ts`): the
  words are already `ACCOUNT_OUTCOME` and `signOutReport`. What repeats is
  a three-line branch on "no account was signed in", and the command builds
  a JSON payload in the same branch, so a shared function is as long as
  the two sites.
- **The trace viewer's in-memory `KeyValueStore`**
  (`packages/trace-viewer/src/main.ts`) **on `createWebviewStorage`**
  (`packages/texra/src/ui/progress/PersistedState.ts`): it would pass a
  host bridge that reads nothing and writes nowhere to save six lines.

- **`executeCommand` for the CLI's three direct `ChildProcess.make` sites**
  (`packages/cli/src/runtime/platform/foregroundCommand.ts`,
  `packages/cli/src/runtime/models/browser.ts`,
  `packages/cli/src/chat/tui/input/clipboardImage.ts`): inherited stdio, a
  detached launch and capped binary output, none of which it offers.
- **The update checks' `{ version, refreshed }` shape and "live fetch"
  adapter** (`packages/cli/src/runtime/platform/updateChecker.ts`,
  `packages/desktop/src/main/desktopUpdateChecker.ts`): two lines each, and
  the brew fetch answers the same shape with its own `refreshed`.
- **`adoptLoginShellEnvironment`'s warning at the CLI service and the
  desktop entry**: each message says what that host runs without the
  environment.
- **`entryDetail` in the `texra service` log sink**
  (`packages/cli/src/commands/service.ts`): that sink is installed as
  trusted, so its entries are not redacted, and its output is kept in a log
  file; printing every annotation there would write more unredacted fields
  to disk. Whether a sink whose output is a file should be trusted at all
  is a separate question for the owner.
- **`formatUtcSecond` for the CLI's `toISOString()` prints**: `texra
  history list` prints the harness's full ISO timestamp, so the details
  view would disagree with it.
- **The `[Pasted text #N +M lines]` chip's plural**
  (`packages/cli/src/chat/tui/input/draftAttachments.ts`): the number
  counts newlines, not lines, and the chip pattern parses the text back.
- **`clampOffset` as `clampListIndex(offset, max + 1)`**
  (`packages/cli/src/chat/tui/state/useScrollableOffset.ts`): six lines
  saved by calling a scroll offset a list index.
- **`firstFittingCandidate` as `Array.prototype.find`**
  (`packages/cli/src/runtime/terminal/terminalText.ts`): a type predicate
  over `T | false | undefined` is no clearer than the loop.
- **`UserQuestion.tsx` chrome rows from `borderedPanelChromeRows`**
  (`packages/cli/src/chat/tui/modals/UserQuestion.tsx`): the values must
  come out the same in a rendered frame, which wants the TUI's own check.
- **One `[warn] [channel]` writer for the CLI's direct stderr warnings**:
  they are outside the stderr sink on purpose (Ink owns the terminal, or
  the process is exiting), and a helper saves no lines.
- **`dynamicSourceFunctions` shared by the bash and zsh completion
  writers**: the same eight lines but for the guard each shell needs.
- **`HOST_OS_PLATFORM` for the `osPlatformOf(process.platform)` calls**: no
  shorter at any site.
- **One terminal minimum size for `desktopPtyHost.ts` and
  `packages/desktop/src/renderer/terminalPane.ts`**: the size the renderer
  sends is decoded as a positive integer before the host clamps it, and
  three lines do not pay for proving xterm never reports zero columns.
- **`sessionOf` on `getComposedPathElement`**
  (`packages/desktop/src/renderer/main.ts`): the shell renders
  `data-session=""` before a project is active, so the selector would be
  harder to read than the loop.
- **`scrollIntoView` for the tab strip's scroll**
  (`packages/desktop/src/renderer/workbenchController.ts`): it also scrolls
  every scrollable ancestor.
- **`Stream.fromEventListener` and an on/off `acquireRelease` helper for
  the desktop's and the CLI's emitters**: the first takes
  `addEventListener`, where Electron's and Node's emitters have `on` and
  `off`; the second has three plain sites, the rest guard a destroyed
  window.
- **A shared "is this a web address" helper**
  (`packages/desktop/src/renderer/main.ts`,
  `packages/desktop/src/main/desktopWindow.ts`,
  `packages/texra/src/latex/overleafProject.ts`): each is `URL.parse` and a
  two-protocol test.
- **A frame-coalescing helper for the `requestAnimationFrame` guards in the
  desktop renderer**: each guard is mixed with the caller's own conditions.
- **"A named terminal, shown, sent a command" through `revealTerminal`** in
  the extension: it reuses a terminal of the same name whose shell is still
  running, so a second install click would type its command into whatever
  the first one is still running, a `sudo` password prompt included.
- **A helper for revealing a file in the system file manager** at three
  extension sites, and **a `panelOptions` getter for the two webview
  panels**: one call each, with different error handling.
- **`hostFailed` for a fixed sentence with no cause words**
  (`packages/extension/src/frontend/hosts/VscodeUiHost.ts`,
  `packages/desktop/src/main/desktopPreviewHost.ts`): `hostFailed` puts its
  sentence before the cause's words.
- **`showLoggedMessage` merged with `showLoggedInfoMessage`**: no shorter.
- **`HttpClientResponse.filterStatusOk` in the trace viewer**
  (`packages/trace-viewer/src/traceHostBridge.ts`): the load error a person
  reads would change from "Failed to fetch trace.json: 404" to Effect's
  status error.
- **One home path for `redactDiagnostics`** (desktop log viewer, CLI
  doctor): the redaction splits on either separator, so normalizing the
  home path changes nothing.

### Scripts

- **`scripts/aliases.mjs` reading the root `paths` through
  `scripts/tsProject.mjs`**: that parses the whole project, listing every
  included file, on each Vite, Vitest and oxlint config load.
- **`reportCheckFailures` for `scripts/verify-desktop.mjs`**: the owner
  calls `process.exit(1)`; the desktop check sets `process.exitCode` so its
  child processes and timers wind down. `resolveMetafileImportPath` and the
  map-building loops of `checkDesktopStartupBundles` as one expression each
  are shorter and no clearer, and `parseArgs` for its one `--app` flag is
  not a gain.
- **A shared `readJson` / `writeJson`, JSON imports for the two manifests
  `packages/harness/scripts/publish-npm.mjs` reads, and its `pnpm pack`
  steps shared with `packages/harness/scripts/example-packed.mjs`**: the
  copies are one or two lines in scripts that otherwise need only Node.
- **`normalizeLineEndings` and the `--check` argument in
  `scripts/sync-notice-files.mjs` and
  `scripts/sync-package-contributes.mjs`**: three lines each, and the two
  normalize different line endings.
- **A forwarded `--` handled one way in every script**: none of the
  `parseArgs` scripts that ignore it is run through `pnpm run … --`; the
  ones that are handle it.
- **`node:assert` for the three-line `assert` of
  `packages/cli/scripts/validate-journeys.mjs`**: an uncaught failure then
  prints the assertion's fields after the message.
- **`Map.groupBy` in `checkForgottenExports`**
  (`packages/harness/scripts/forgotten-exports.mjs`): tried; the names need
  a second map and the result is the same length.
- **`events.once` for `waitForTermination`**
  (`scripts/smoke-process-utils.mjs`): `once` rejects on an `error` event,
  which the function must not read as an exit.
- **`import.meta.dirname` in `packages/harness/scripts/bundle.mjs`**: the
  file still needs `fileURLToPath` for the QuickJS module.

### Test support

- **`Effect.flatMap(TestSession.open(...), sessionHandleOf)` as a helper**:
  each site passes different roots and options; the no-argument form
  already reads `testSessionHandle`.
- **`makeTempDir`, `useTempDirs` and `withTempDirEffect` for the suites
  that keep their own `mkdtempSync`**, and
  `packages/harness/test/tools/McpServerPlugin.vitest.ts` on
  `makeTempDirectoryScoped`: the owners resolve the real path and are
  asynchronous where the hook copies are synchronous, and the last would
  need `FileSystem` provided at four more sites.
- **A `pollUntil` for the suites' `Effect.repeat` with a spaced schedule
  and a timeout**: interval, timeout, clock and failure message differ at
  each site.
- **A `runIdOf('…')` helper for `Schema.decodeSync(RunIdSchema)(…)`**: no
  line saved.
- **`runStart` at the `custom:search` rows in
  `packages/harness/test/shared/session/sessionViewUpdate.vitest.ts`**:
  those are display rows, whose `parent` carries a `uid` the draft fixture
  does not.
- **`processRunning` in `src/test-kernel/support/testTempRoot.ts`**: it is
  Vitest's global setup and imports only `node:` modules; the owner would
  load Effect and the harness logger into Vitest's main process.
- **`restoreMocks` or `unstubGlobals` in the Vitest config**: both reset
  before each test, which would undo what a `beforeAll` set up.

### Schema primitives

- **The small files of `packages/harness/src/shared/schemas/` merged into
  one primitives file** (`lineChanges.ts`, `fileFields.ts`,
  `toolDependencyStatus.ts`): every symbol stays as it is, so it deletes
  files and no component, and rewrites imports inside `schemas/`.
- **A shared timeout field for the "integer, at least 1000 ms, at most a
  maximum" inputs** (`packages/harness/src/tools/core/inputSchema.ts`,
  `packages/harness/src/tools/bash.ts`,
  `packages/texra/src/tools/setup/SendToTerminalTool.ts`): the maximum
  differs per tool, and so does whether there is a default; a helper with
  parameters adds an element and changes what a model reads.
- **One name for the discriminator of the command-union tools** (`command`
  in some, `action` in others): a string each tool's model reads, with no
  shared owner; renaming is a format change that deletes nothing.
- **One `PositiveIntSchema` for `packages/llm/src/protocol.ts` and
  `packages/harness/src/shared/schemas/nonNegativeInt.ts`**: sharing it by
  re-export keeps both names and ties the harness's base vocabulary to llm
  for two lines.
- **`OneBasedLineSchema` at the `>= 1` count fields** (`head_limit` in
  `packages/harness/src/tools/grep.ts`, `elided` in
  `packages/harness/src/shared/schemas/traceEvent.ts`) **and at
  `LspPositionSchema`** (`packages/texra/src/tools/lean/leanTypes.ts`): the
  first two are counts, not editor lines, and an LSP position is 0-based.
