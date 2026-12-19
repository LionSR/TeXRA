# Data shapes the daily audit verified and did not land: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled data-structure audit, which each morning runs three
read-only scans (the harness and llm, the app, the four hosts) for a fact
stated twice, one state spelled as several fields, and fields no code reads,
lands what fits a PR and records the rest. This note covers its runs from
2026-11-18 to 2026-12-15 and replaces the daily notes, whose text is in git
history. Every item below was checked against `main` at `825b3ab`: its files
and symbols exist, and no later run took it. The run of 2026-12-17 took or
closed items 1 to 3. The run of 2026-12-18 closed the old items 4 and 33,
which had landed, so every item after 32 moved up by one, and added items
59 and 60.

## Open

### Waits on a decision: stored rows and stored values

5. **An installed plugin spells git-or-local as optionals.**
   `InstalledPluginSchema`
   (`packages/harness/src/shared/schemas/installedPlugin.ts`): an absent
   `commit` is the hidden "local" case, `ref` means something only for git,
   and a local record stores its path twice (`source` and `path`). Readers
   test `commit === undefined`
   (`packages/harness/src/common/plugins/installedPlugins.ts`,
   `packages/harness/src/common/plugins/pluginTrust.ts`,
   `packages/cli/src/commands/plugin.ts`,
   `packages/texra/src/ui/copy/plugins.ts`). Proposed:
   `origin: { kind: 'local' } | { kind: 'git'; url; ref?; commit }` beside
   `path`. The record is the stored `plugins.installed` global value, which
   has no version: an existing install record would fail its decode and the
   user's installed plugins would stop loading. Needs the owner's word that
   this is acceptable before 1.0.
6. **A continuation anchor stores a count its fingerprint already fixes.**
   `ResponsesAnchorSchema.coveredItems` and the Google anchor's
   `coveredSteps` (`packages/llm/src/message.ts`): each is a function of the
   prefix that `coveredMessages` and `prefixFingerprint` already pin, and its
   one reader compares it with a recomputation
   (`packages/llm/src/api/openaiResponsesLower.ts`,
   `packages/llm/src/api/googleInteractions.ts`, which lowers the whole
   prefix to take a length). Deleting both removes `coveredItemCount` and
   the Google prefix lowering, about 35 lines in three files and one fixture.
   The anchor is stored in run history
   (`packages/harness/src/shared/schemas/storedTurn.ts`) and `Continuation`
   is on the llm entry. The count is also a second check against a change to
   the lowering that forgets the fingerprint's domain version, and the
   Google lowering can fail on its own. The owner says whether one check is
   enough.
7. **`TurnResult.returnedModel` has no reader.** `packages/llm/src/turn.ts`
   (`IdentitySchema`, spread into `TurnResultSchema`) and
   `packages/harness/src/shared/schemas/storedTurn.ts`; produced in
   `packages/llm/src/api/assembleTurn.ts` and
   `packages/llm/src/api/background.ts`, read only by suites and the API
   reports. It is stored provenance on a turn row and on the llm entry, so
   what a trace keeps is the owner's call. The field has machinery of its
   own in llm (the carry across polls in `googleInteractions.ts`,
   `Learned.model` in `background.ts`), about forty lines; removing it also
   removes the check that a response did not change its model name.
8. **`ToolFileAttachment` holds `bytes` beside `digest`.**
   `packages/harness/src/shared/schemas/toolResult.ts`: two optional fields
   read in order by one reader (`captureAttachments`,
   `packages/harness/src/agent/runtime/run/mediaInput.ts`); only `digest`
   has a producer in the repo
   (`packages/harness/src/tools/codemode/ScriptTool.ts`). Proposed: one
   `content` union. The type is on the plugin surface, where an outside
   plugin may set `bytes`; needs a decision on that API.

### Waits on a decision: public, plugin and CLI output surfaces

9. **Error fields restate the message and no code reads them.**
   `packages/harness/src/shared/config/settings.ts`: `key` on
   `ConfigWriteFailed`, `StateReadFailed`, `StateWriteFailed` and
   `StateValueInvalid`, and `target` on `ConfigWriteFailed`. Twelve
   producers; the one reader copies one error's `key` into another's
   (`packages/harness/src/shared/state/disabledTools.ts`). Three producers
   in `packages/texra/src/controllers/server/serviceSession.ts` and
   `packages/texra/src/model/setupCredentialAccess.ts` pass a comma-joined
   list or a provider id, because the field is required. The same holds for
   `SecretsFailed.operation` and `key`
   (`packages/llm/src/providers/credentials.ts`),
   `SessionOptionsConflict.storage`
   (`packages/harness/src/shared/session/database.ts`) and
   `ToolsRefused.tools` (`packages/harness/src/effect/errors.ts`). About 35
   lines in 14 files. Every one is on a public entry (the plugin surface,
   the harness and llm indexes), and `flattenError`
   (`packages/harness/src/logger/formatLogData.ts`) writes an error's own
   fields into log data, so "no code reads it" is not "nothing shows it". At
   four producers the message does not carry the key. `ToolsRefused` is also
   in the service's `TaskStartFailed` union. The precedent is
   `SecretsFailed.reason` in the storage errors note
   (`a4f05d0:.agents/docs/proposed/simplification/2026-11-03-storage-errors-and-stop-paths.md`);
   the owner says whether the log keeps the structured field.
10. **`Unavailable.runId` has seventeen producers and no reader.**
    `packages/harness/src/shared/session/runtimeRequest.ts`: readers take
    `reason` alone (`packages/texra/src/ui/copy/requestErrors.ts`). The run
    id is not in the message, so a logged `Unavailable` would stop naming
    its run; the error is in `RequestErrorSchema`, which the
    window-to-service transport encodes, and on the schemas entry.
11. **`ToolPathResolution.relative` has no reader.**
    `packages/harness/src/tools/pathResolution.ts`: every consumer reads
    `absolute`, `fsPath` or `display`. Three lines. The type is on the
    plugin surface (`packages/harness/src/tools/pluginSurface.ts`), where an
    installed plugin's native code may read it.
12. **`ToolDefinition.description` is optional and four readers fill it
    in.** `packages/harness/src/shared/schemas/toolDefinition.ts`: both
    producers in the harness set a description (`defineTool` requires one,
    the MCP adapter writes a sentence when the server gives none), yet
    `packages/harness/src/tools/catalogEntries.ts`,
    `packages/harness/src/tools/codemode/declarations.ts` and
    `packages/harness/src/tools/codemode/discovery.ts` each write
    `description ?? ''`. A native plugin's hand-written tool is checked for
    a `name` alone (`packages/harness/src/tools/nativePlugins.ts`), so a
    required description is a rule on the plugin surface, which the owner
    decides. The fallbacks go when that check asks for the field.
13. **`RetryTransientFetchOptions.retries` is 2 at every producer.**
    `packages/harness/src/tools/timeouts.ts`: the three producers
    (`packages/harness/src/tools/web/WebFetchTool.ts`,
    `packages/harness/src/tools/web/WebSearchTool.ts`,
    `packages/texra/src/tools/lean/LoogleTool.ts`) each pass 2 through a
    constant of their own. A constant beside `retryTransientFetch` deletes
    the field and the three constants, about eight lines. The type is on
    the plugin surface, where a plugin's own tool may want another count,
    and one suite passes 1 to keep its run short.
14. **`readFileContent` takes two display paths.**
    `packages/harness/src/tools/ExecutionsTool.ts`: `directoryErrorPath` and
    `resultPath`. One caller passes the same value twice; the other passes
    the path as the model wrote it for the error and the resolved one for
    the result. One `displayPath` deletes a field and half the comment, and
    changes the error text the model reads for a workspace file whose
    written path differs from the resolved one.
15. **`SkillLoadIssue.name` is read by no code.**
    `packages/harness/src/skills/skillLoader.ts`: seven producers, no field
    reader. It reaches the CLI's `skills` NDJSON record whole
    (`packages/cli/src/commands/skills.ts`), so dropping it changes that
    output.
16. **`texra auth <plan> login` has a `loginPayloadExtras` hook with one
    producer.** `packages/cli/src/commands/_helpers/subscriptionAuthCommand.ts`:
    a `Record<string, unknown>` hook whose one producer
    (`packages/cli/src/commands/auth.ts`) adds ChatGPT's `accountId`. Every
    `SubscriptionAccount` already carries `accountId`, and the `status`
    subcommand of the same helper prints it for every plan. Writing it in
    the shared login payload deletes the hook and the options object, about
    ten lines. `texra auth grok login --output-format json` then gains
    `accountId: null`, an output change the owner signs off.

### Waits on a decision: app wire shapes and product behavior

17. **`PlanUsage.account` puts two collections in one list.**
    `packages/texra/src/shared/model/subscriptionUsage.ts`: the usage page
    is one `PlanUsage[]` that holds a plan's meter and each signed-in
    account's meter, marked by an optional `account`. The status bar, the
    CLI and the desktop shell decode the field and never read it; each
    Settings account row finds its meter by route, `'account' in usage` and
    a key match
    (`packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`),
    and `SubscriptionUsageRow.ts` beside it hides the plan heading when it
    is set. Proposed: the account meters keyed by provider and account key
    beside the plan meters, or each account's usage on its
    `SubscriptionAuthStatus` account. Needs a decision on which, and it
    changes the settings-view wire shape; about twenty lines.
18. **The dashboard card's `setup` renames `actions` to `installActions`.**
    `packages/texra/src/controllers/settingsView/pluginRows.ts`
    copies six fields one by one into the wire
    `ToolDashboardItemSchema.setup`
    (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`), only
    to rename `ToolPluginSetup.actions`. Naming the wire field `actions`
    lets the producer spread the card's setup. A settings-view wire rename
    for about six lines.
19. **The desktop file tree marks neither the open file nor an unsaved
    one.** `packages/desktop/src/renderer/fileTree.ts`: the tree's state
    once declared an open path and an unsaved set that no code wrote, and
    both were deleted instead of wired. Which file is "the open one" is not
    a fact the workbench holds as one value: each dock group has its own
    active tab, and the files panel itself becomes the dock's active panel
    when a row is clicked. The unsaved dot is well defined (the workbench
    hears `onDirtyChange` per path) and already shows on the tab; a second
    mark in the tree is a product choice.
20. **`desktop:showPdf` sends a title beside the URL that names the file.**
    `packages/desktop/src/shared/desktopPdfMessages.ts`: `title` is the
    basename of the path `pdfUrl` was built from, and a PDF tab is the one
    kind whose title `openWorkbenchTab`
    (`packages/desktop/src/shared/desktopShellState.ts`) takes from its
    caller. Deriving it in the renderer needs the basename of a decoded
    `file:` URL to equal `path.basename` of the original for UNC and
    percent-encoded names, which was not run on Windows, and an E2E spec
    asserts the tab text. About ten lines.
21. **An agent CLI's effort never reads the saved reasoning level.** Not a
    shape. `agentCliReasoning`
    (`packages/texra/src/tools/agentCli/agentCliModel.ts`) takes the route's
    efforts and neither caller passes the user's saved level. Whether Claude
    Code and Codex children should start at the saved level is open.
22. **A declined request takes a note on the web and not always in the
    terminal.** Not a shape. The web request card always offers a note on a
    decline (`packages/texra/src/ui/progress/components/BaseRequestPanel.ts`),
    while the terminal offers one only where the kind declines with a note
    the agent reads (`packages/cli/src/chat/tui/modals/ConfirmCardState.ts`):
    a question's Skip takes a note on the web and none in the terminal.
23. **`presentsStoreMovedAside` is a per-command flag for what the outcome
    decides.** Not a shape. `packages/cli/src/commands/resume.ts` does not
    set the flag (`packages/cli/src/runtime/platform/initPlatform.ts`), yet
    a resume of a chat run mounts the chat, which appends the notice itself
    (`packages/cli/src/chat/tui/runChatTui.tsx`). With no service and a
    moved-aside store, `texra resume <id>` says it on stderr and again in
    the transcript. A per-command flag cannot be right for `resume`, which
    is headless for a program run and a chat otherwise; the fix is one emit
    where the local session opens.
24. **`DesktopWindows.reopen` has one outside caller that could call
    `focus`.** `packages/desktop/src/main/desktopWindows.ts`: the `activate`
    handler in `packages/desktop/src/main/index.ts` calls `reopen()` with no
    argument when no window exists, where `focus()` does the same. If
    Electron reports no windows before the `closed` event reaches the
    state, `focus()` would show a destroyed window where `reopen()` does
    nothing. Not proven unreachable, and not run on macOS.

### Small, or not clearly simpler

Each was verified and is a few lines; take one with other work in its file.

25. **`AgentConfig.skills` is optional while its sibling lists default to
    `[]`.** `packages/harness/src/shared/schemas/agentConfig.ts`: `tools`,
    `inputFiles`, `contextFiles` and `mediaFiles` decode with a `[]`
    default; `skills` is `Schema.optional`, and readers write `?? []`
    (`packages/harness/src/agent/runtime/loop/runLoop.ts`,
    `packages/harness/src/agent/runtime/loop/step.ts`,
    `packages/texra/src/controllers/session/surfaceLaunch.ts`). A stored
    `run.config` row without the field still decodes under a default, so no
    version moves. About ten lines across four readers and five producers;
    a request's `skills` and `RunInput.activated` must stay optional, so
    two spellings remain either way.
26. **`processFacts` passes through five holders.**
    `packages/cli/src/chat/tui/panes/staticTranscriptRing.ts`: the chat's
    `cwd` and `version` go from `chatScrollback` into every
    `advanceScrollback` input and onto the header item, and
    `packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`
    supplies them and reads them back off the item. The component could
    read them from the scrollback it holds, about eight lines. The header's
    byte estimate counts the two strings.
27. **`DesktopProjectRegistry.activate` and `close` take a root from
    callers that hold the project.**
    `packages/desktop/src/main/desktopProjects.ts`: six callers unwrap a
    `DesktopProject` to `roots.workspace` and the registry finds it again.
    The lookup runs inside the selection lane, where it also drops a
    project that closed while the caller waited; passing the project needs
    an `includes` test in its place, for about eight lines.
28. **`desktopCommandPaletteShortcut` restates a palette entry's label and
    accelerator.** `packages/desktop/src/renderer/desktopShortcutRegistry.ts`
    repeats `shortTitle ?? title` and `toElectronAccelerator` from
    `paletteEntries` (`packages/desktop/src/shared/desktopCommandSurface.ts`).
    The palette command is not a `DesktopCommandId` and has no icon, so one
    `paletteEntry(id)` for both needs an optional icon; about six lines.
29. **The desktop command actions rename each command id.**
    `DESKTOP_COMMAND_HANDLERS`
    (`packages/desktop/src/shared/desktopCommandSurface.ts`) maps each
    command id to one method of `DesktopCommandActions`, whose one producer
    is the renderer's actions object (`packages/desktop/src/renderer/main.ts`).
    An object keyed by command id would delete the table and the interface,
    about twenty lines. The method names say what the action does where an
    id says which command asked, and the settings tab commands share one
    method with an argument, so the keyed object needs an intersection
    type.
30. **`DesktopLogIpcOptions` is a five-entry port with one producer.**
    `packages/desktop/src/main/desktopLogIpc.ts`: three of the five entries
    (`logFile`, `copyLog`, `following`) capture nothing of the window that
    builds them (`packages/desktop/src/main/desktopWindow.ts`). About
    twelve lines and no reader branch.
31. **`SUBSCRIPTION_SECTIONS` repeats its key as `providerId`.**
    `packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`:
    each row's `providerId` is its key, held in step by a mapped
    `satisfies`. The one consumer
    (`packages/texra/src/ui/settings/tabs/SubscriptionsTab.ts`) holds the
    key. The element would take the id and look its own row up, which moves
    the lookup and deletes about four lines.
32. **`RunChatInit` is one choice in three optional fields.**
    `packages/cli/src/chat/tui/runChatTui.tsx`: `setup`, `modelOverride`
    and `initialResume`, of which each producer sets exactly one. A union
    on `kind` states the rule in the type and deletes no reader branch.
33. **`AssemblyOptions.provider` restates the protocol.**
    `packages/llm/src/api/assembleTurn.ts`: each codec passes a fixed label
    per protocol ('Anthropic', 'Google', 'The model') and passes the same
    label by hand to its argument and stream decoders
    (`packages/llm/src/api/anthropicMessages.ts`,
    `packages/llm/src/api/googleInteractions.ts`,
    `packages/llm/src/api/openaiResponsesCodec.ts`). A label table keyed by
    `origin.protocol` gives it one source at an equal line count, and the
    Responses protocol serves several vendors under one generic label.
34. **`TextInputDisplayRow.breakKind` has a value no reader tells apart.**
    `packages/cli/src/chat/tui/input/textInputDisplay.ts`: `'soft' | 'hard'
    | 'end'`, of which the readers test `'soft'` alone. A `soft: boolean`
    says the same; no line comes out.
35. **The `read_error` to `source_error` promotion tests what its producers
    always set.** `packages/harness/src/skills/loadSkills.ts` tests a
    severity and a path that its two producers always set.
36. **The brand icon names are written twice.** The `brand-*` names in
    `ICON_NAMES` (`packages/texra/src/ui/wa/iconNames.ts`) repeat the keys
    of `MAKER_MARKS` (`packages/texra/src/ui/wa/makerMarks.ts`), held in
    step by a `satisfies`. The names file is the light one that code
    without artwork imports, so deriving the names would pull the paths
    into it. The resolver's two maps
    (`packages/texra/src/ui/wa/webAwesomeIcons.ts`) could be one map of
    rendered SVG, built for every icon at load instead of on demand.
37. **The three agent CLIs each build a turn's token usage their own way.**
    `packages/texra/src/tools/agentCli/antigravity.ts`,
    `packages/texra/src/tools/agentCli/codex.ts` and
    `packages/texra/src/tools/agentCli/claudeAgent.ts`. One helper in
    `packages/texra/src/tools/agentCli/agentCliShared.ts` is about fifteen
    lines; the usage rules differ by provider (reads inside or beside the
    input, cache writes), so it takes most of them as arguments.
38. **The settings tabs' `section` defaults are always overwritten.**
    `ModelsTab`, `AgentsTab` and `LaTeXTab`
    (`packages/texra/src/ui/settings/tabs/ModelsTab.ts` and its siblings)
    restate the first entry of `SETTINGS_PAGE_SECTIONS`, and
    `packages/texra/src/ui/settings/SettingsApp.ts` always sets the
    property. A property with no default needs a definite-assignment `!`.
39. **The extension's `signInSubscription(providerId)` receives `'chatgpt'`
    at both starts.**
    `packages/extension/src/progressView/extensionHostRequests.ts`. Four
    lines.
40. **`RailProject.pending` stores `attentionOf(view).requests` beside
    `view`.** `packages/desktop/src/renderer/desktopShell.ts`: a one-render
    cache added for speed.
41. **`ConfirmCard`'s `extraActions` has one producer.**
    `packages/cli/src/chat/tui/modals/ConfirmCardState.ts`: only the plan
    card passes it; its labels and its compact rule are the plan's own.
42. **`TurnParts` restates the content parts of two turn types.**
    `packages/harness/src/shared/session/runFacts.ts`: it lists the parts
    of llm's turn and the stored turn so one function reads both. A `Pick`
    over the union of the two would replace its fourteen lines; not tried,
    and it ties the helper to both packages' part lists.
43. **`EditorFileEntry` restates a wire element.**
    `packages/desktop/src/renderer/editorTree.ts` restates the `entries`
    element of `packages/texra/src/shared/session/sessionFrames.ts` and
    turns `isDirectory` into a `kind`.
44. **`StatusBarChrome.subscriptionProbeFailed` is true only when
    `modelAccess` is undefined.**
    `packages/cli/src/chat/tui/panes/statusBarDisplay.ts`: one
    `'probeFailed'` value would say both.
45. **Two CLI key types restate Ink's `Key` by hand.** `ReturnKeyInput`
    (`packages/cli/src/tui/inputKeys.ts`) and `TextInputKey`
    (`packages/cli/src/chat/tui/input/textInputBindings.ts`).
46. **`DeclarationSchema` restates llm's tool-definition schema.**
    `packages/harness/src/agent/runtime/run/recordedRequest.ts`; llm does
    not export its schema.
47. **`renderSettingsBanner`'s `className` and `variant` have one caller
    and one value each.** `packages/texra/src/ui/wa/settingsBanner.ts`. The
    helper is in the UI kit, so whether it keeps the two knobs or moves
    into its one tab is a kit decision.
48. **`UpdateCheckFetchResult.refreshed` restates "a version came back".**
    `packages/texra/src/utils/system/updateCheck.ts`: the desktop producer
    (`packages/desktop/src/main/desktopUpdateChecker.ts`) sets it to what
    its one reader has already tested; only the CLI's Homebrew path
    (`packages/cli/src/runtime/platform/updateChecker.ts`) can say
    otherwise. A `stale` mark set by that path alone says the same, at an
    equal line count.
49. **`CliRuntimeHost` is an interface with one implementation.**
    `packages/cli/src/runtime/headless/cliPresentationHost.ts`: used as
    that function's return type. Inferring it loses the members' comments.
50. **`FolderDialogOptions` is an options type with one caller.**
    `packages/extension/src/frontend/ui/dialogs.ts`.
51. **`LatexToolchainProbe.installed` is a set built from `tools` beside
    it.** `packages/texra/src/latex/latexToolchain.ts`; two readers, so
    dropping it moves the derivation to both.
52. **`Placement.openForm?: 'skills'` is a one-value literal the reader
    names again.** `packages/texra/src/shared/settings/settingSurfaces.ts`:
    the CLI's config form tests it for truth and then names `'skills'`
    itself (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`).
53. **`UserQuestionPromptLine.kind` has two values no reader tells apart.**
    `packages/cli/src/chat/tui/modals/UserQuestion.tsx`: `'context'` and
    `'overflow'`.
54. **A queued follow-up's `holdUntil?: 'turn'` is a one-value literal used
    as a flag.** `packages/harness/src/shared/schemas/followUp.ts` and the
    request beside it (`packages/harness/src/shared/session/runtimeRequest.ts`);
    the field is on the stored queue row.
55. **`ViewParts` is copied field by field onto private fields.**
    `packages/extension/src/progressView/ProgressViewProvider.ts`: holding
    the parts saves about ten lines and is a style choice.
56. **`chatgptReplyUsage` puts four headers into a record and picks them
    back out by key.** The `fields` record in
    `packages/llm/src/providers/planUsage.ts`.
57. **The desktop logs pane's `loading` status occurs only in the initial
    literal.** `LogViewerState.status`
    (`packages/desktop/src/renderer/logsPane.ts`) is `'loading'` only
    there, always with no entries. `snapshot: { entries; meta } |
    undefined` would say so, for about the same line count.
58. **A `run.children` progress entry carries `agentName` beside the
    `identity` it is computed from.** `childRow`
    (`packages/cli/src/runtime/headless/sessionProgressSubscription.ts`)
    writes `runIdentityName(child.identity)` next to `identity`. No code
    reads it, but the entry is the CLI's NDJSON progress output and
    `docs/guide/texra-cli.md` lists the field, so dropping it is an output
    change the owner signs off. One line and a line of the guide.
    It waits on a decision, as the CLI output items above do.

59. **`SubscriptionCoordinator.signInWithDeviceCode` is optional beside a
    `signInWithBrowser` that fails for a device-code provider.**
    `packages/llm/src/oauth/subscriptionCoordinator.ts`: the policy behind
    it states its sign-in as one `signIn` union (`browser` or `device`)
    since 2026-12-18, but the coordinator still offers two methods, one
    absent and one that fails, and its one caller
    (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
    picks by testing the optional. One `signIn` member of the same two
    cases would delete the failing path and the test. The interface is on
    llm's node entry, so it waits on a decision, as the public items above
    do; about twenty lines.
60. **The `/tasks` form keeps three collections per request id with three
    lifetimes.** `packages/cli/src/chat/tui/forms/TasksForm.tsx`: `decided`
    (never pruned), `previews` (pruned to the open requests) and the
    `asked` ref (never pruned). One map of `{ decided, preview? }` pruned
    by the existing effect says "asked" as "an entry exists"; about ten
    lines, and the fetch-once rule of a tool edit's preview needs a run in
    the terminal.

## Checked and left

### Harness and llm

- **`RunParent.call.callId`**
  (`packages/harness/src/shared/schemas/sessionEvent.ts`): listed here as
  unread until 2026-12-17. `launchingCall`
  (`packages/harness/src/controllers/session/rowReader.ts`) now compares it
  with the call it finds by card, so the field has a reader. The card alone
  already names the call; whether that second comparison is wanted is the
  reader's author's call.
- **`Launches.initialChildren`**
  (`packages/harness/src/shared/transcript/scriptStage.ts`): a `WeakMap`
  that only ever holds the one listing it was built from. A pair of fields
  says the same and removes no line.
- **`ExecResult.success`**
  (`packages/harness/src/utils/system/execUtils.ts`): derived from `end`,
  but read at about forty sites, each of which would spell
  `end._tag === 'Exited' && end.code === 0`.
- **`ExecuteCommandBaseOptions.buffer`** (the same file): the only value
  written is `false`, by the callers that also stream, but dropping it
  makes "a callback means nothing is retained" an implicit rule of a public
  option.
- **`RunEnding.report` as null or absent**
  (`packages/harness/src/agent/storage/runLifecycle.ts`): making it
  required adds `report: null` at five sites to delete one `?`.
- **A spend cap's `maxCostUsd ?? null`** (the same file): the coalesce is
  the registration's default for every launch that names no cap; removing
  it makes each of them, and the suites' fixtures, name `null`.
- **`RunRows.grants` grouped with `start`**
  (`packages/harness/src/shared/session/runRowsShape.ts`): nothing read
  produces grants before a start, but the session view's own `RunRows` has
  no guard, so the grouping is unproven.
- **`RunHistoryRefused.runId`, `RunHistoryInconsistent.commit` and
  `.reason`, `HostPresentationFailed.event`, `JsonRpcRequestError.method`**:
  no code reader, but each is diagnostic and absent from its message; the
  suites assert the `reason` values and the error is on the plugin surface.
- **`run.start.provenance.from.uid`**: read by no one, but it is the source
  run's incarnation, the coordinate `RunParent.uid` keeps for the same
  reason.
- **`run.start.identity.agent`**: restates `run.config`'s `label`, but the
  identity is the run's durable authority, read before any config.
- **`ScriptCallPayload.callId`**: derivable from the script call id and
  sequence, but the dispatch reads its two call records by one shape;
  without it every reader branches.
- **`ToolRowModel.isEdit` and `ToolRowModelContext.interrupted`**
  (`packages/harness/src/shared/transcript/toolRowModel.ts`): the first is
  derivable from the sections, but it is there so that no renderer decides
  it; requiring the second changes four lines to save none.
- **`WebSearchPayloadSchema.query`**
  (`packages/harness/src/shared/schemas/toolCard.ts`): always set by its
  one producer, but it can be empty, so the readers' checks stay.
- **`AgentRuntimeEmitOptions`**
  (`packages/harness/src/agent/runtime/runtimePresentationEvents.ts`): a
  one-field bag with one producer, but it and `Notices.emit` are public.
- **`ScriptRequest.cpuBudgetMs`**
  (`packages/harness/src/agent/codeSandbox/codeSandbox.ts`): no source
  caller sets it, but a suite sets 200 ms to reach the budget error without
  a 30-second loop.
- **`ToolEditApprovalResult.lineChanges?` and `.startLine?`**
  (`packages/harness/src/tools/approval/toolEditApproval.ts`): the one
  producer sets both, but no reader branch goes and the type is public.
- **`Dispatch.pluginOf`**
  (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`): derivable
  from the step's offered tools, but it is an index built once and read per
  call.
- **`injectTools` and `injectInstalled` as one union,
  `DelegationProposalDecision` as a union, `RunControls` flattened**
  (`packages/harness/src/agent/runtime/`): each comes out at the same line
  count.
- **`RunRegistry.answers`**
  (`packages/harness/src/agent/runtime/runRegistry.ts`): a map of maps, but
  the loop takes every answer of one run at once, so the nesting is the
  read.
- **`appendRow`'s `sourceResponse?: string | null`**
  (`packages/harness/src/agent/runtime/loop/rows.ts`): no caller passes
  `null`, but the parameter defaults to the `null` the row stores.
- **`RunView.thinkingActive` and `compactingActive`,
  `ToolEnv.workingDirectory` beside `cwd`, `RunProcessOptions.maxChars` and
  `drainGrace`**: each is read or differs from its default.
- **`SkillSource.label`** (`packages/harness/src/skills/skillSources.ts`):
  equals `scope` at most producers; a default adds a `??` at three readers.
- **`SubscriptionSessionStatus` as a signed-in union**
  (`packages/llm/src/oauth/subscriptionCoordinator.ts`): it would reach the
  app's wire schema and about fifteen `.signedIn` readers.
- **`traceFrame`'s `cut = null`**
  (`packages/trace-viewer/src/traceFrames.ts`) and `runResumeCommand`'s
  `fork = false` (`packages/cli/src/commands/resumeRun.ts`): one production
  caller each always passes the argument, but the suites call both without
  it.

### App

- **`ModelSelectionItem`**
  (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`): copies
  five fields of a `ModelOptionData` and adds four of its own; carrying the
  option whole sends the picker's unread fields to the settings view for no
  fewer lines.
- **`buildPluginRows`**
  (`packages/texra/src/controllers/settingsView/pluginRows.ts`): copies
  thirteen fields of a plugin listing, but the settings view's outbound
  message is not encoded on send, so passing the listing whole would post
  its path, trust record and hooks to the webview.
- **`PluginActionMessage` as a union of two kinds**
  (`packages/texra/src/shared/settingsView/pluginMessages.ts`): written and
  dropped. Every member of the settings view's inbound union is a struct
  with one `command` literal, which the desktop reads to list the commands
  (`packages/desktop/src/main/desktopSettingsIpc.ts`).
- **`ModelsTabSurface.label` and `.description`**
  (`packages/texra/src/shared/settings/settingSurfaces.ts`): one row sets
  them, but moving the copy to the row's own title changes what `/config`
  shows for it.
- **`HostSnapshot.setup.ready`**
  (`packages/texra/src/shared/session/hostSnapshot.ts`): the welcome page's
  Models band reads it
  (`packages/texra/src/ui/progress/components/WelcomePage.ts`).
- **`HostCommand` `toolEdit.grant`**
  (`packages/texra/src/shared/session/hostRequest.ts`): means something
  only for an approval, but its handler takes the three fields whole; a
  union adds lines.
- **`LeanServerInfo.errorMessage`**
  (`packages/texra/src/tools/lean/leanServerInfo.ts`): renaming it to
  `message` removes no line, and spreading the server's end would carry its
  `cause` into the listing.
- **`FROM_LSP_SEVERITY`**
  (`packages/texra/src/tools/lean/direct/leanServer.ts`): spelled from its
  key, but the typed result needs a cast or a `decodeTo`, so no line comes
  out.
- **`LATEX_DEPENDENCIES.installs`**
  (`packages/texra/src/shared/constants/latexToolchain.ts`): not the first
  or last tool of each `needs` group, so it is a column of its own.
- **`ToolStatus` in `packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`**:
  has the fields of the LaTeX probe's status, but its `name` is any binary
  the user asks about; one type for both loosens the probe's.
- **`findCommand`'s `{ path }` option**
  (`packages/texra/src/utils/system/binaryResolver.ts`): one caller sets
  it, but dropping it stops a configured `.pl` path from launching through
  `perl`.
- **`AgentCliProvider`**
  (`packages/texra/src/tools/agentCli/agentCliShared.ts`): its rows differ
  in every column.
- **`ServiceUnavailable.failure.kind`**
  (`packages/texra/src/controllers/server/client.ts`) and
  **`TerminalRunFailed.reason`** (`packages/texra/src/hosts/uiHosts.ts`):
  every case is branched on or worded by.
- **`InputField.placeholder` and `.secret`** (the same hosts file):
  requiring `secret` adds a `false` at one producer for two coalesces.
- **`service.hello`'s `protocol` payload and `PROTOCOL.shapes`**
  (`packages/texra/src/controllers/server/service.ts`,
  `packages/texra/src/controllers/server/protocol.ts`): unread by the
  handler and read only by a suite, but the shape is the pinned stability
  contract of `service.hello` and `service.stop`.
- **A typed service for the app's plugins**, in place of the two casts of
  a registry entry to `TexraPlugin`
  (`packages/texra/src/controllers/session/hostSnapshotSource.ts`,
  `packages/texra/src/controllers/settingsView/pluginRows.ts`): it
  adds about as many lines as the casts cost.
- **`SubscriptionSignOutResult`**
  (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`):
  a one-field bag, but a bare `string | undefined` answer of a sign-out
  reads as its result, not as why a preference write failed.
- **`ModelAccessPreferenceOutcome`'s `'enabled' | 'disabled'`**
  (`packages/texra/src/controllers/modelAccess/modelAccessPreference.ts`):
  equals the caller's argument, but the CLI switches on the literal.
- **`ModelChoice`**
  (`packages/texra/src/ui/progress/components/ModelPicker.ts`): copies
  `value` and `label` from the row it carries, but `disabled` is computed
  and the unlisted model has no row.
- **`renderRevealButton`'s `kind`**
  (`packages/texra/src/ui/progress/components/StageList.ts`): `'timeline'`
  when its scope is; derivable only if no stage id can be that string.
- **`RunTabs.topLevelOnly`**
  (`packages/texra/src/ui/progress/components/RunTabs.ts`): set only beside
  `activeOnly`, but its comments say the desktop rail sets it; either the
  comments are stale or the rail is missing the flag, and the owner says
  which.
- **`LaTeXTab.settings` and `.loaded`**
  (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`): one optional value
  in two props, but eleven readers would each need the narrowed value.
- **`HEADING_TAGS`** (`packages/texra/src/ui/wa/emptyState.ts`): each value
  is spelled from its key, but a tag built from a string needs lit's
  `unsafeStatic`, and the table of `literal` tags is what avoids it.
- **`WaIconOptions.title`** (`packages/texra/src/ui/wa/webAwesomeIcons.ts`):
  set by two callers.
- **The copy fields `DELEGATION_APPROVAL_COPY.cliExplanation`,
  `PLAN_GOAL_COPY.cliNotice` and the account copy's `deviceCodeLabel`**: a
  scan reported them unread; the CLI's modals and account form read all
  three.

### CLI

- **`ListFormProps.selectMarginTop`**
  (`packages/cli/src/chat/tui/forms/_shared/ListForm.tsx`): a number that
  is 1 at its six producers and absent elsewhere; a boolean changes two
  readers and removes no line.
- **`slashPaletteOpen` and `reverseSearchOpen`**
  (`packages/cli/src/chat/tui/state/cliState.ts`): never both true, but one
  `inputOverlay` field would need the palette's effect to leave a reverse
  search alone on cleanup, which adds an ordering rule.
- **The chat's three context records**
  (`packages/cli/src/chat/tui/commands/handlers/slashContext.ts` and the
  two controllers' init records): they share seven members, but one record
  would make three suites build all of it.
- **`SlashFormProps.onPersist` with `echoOnPersist`**
  (`packages/cli/src/chat/tui/commands/slashRegistry.ts`): the flag picks
  between an echo on persist and an echo on failure, so one nullable does
  not say it.
- **`AttachedTaskActions`**
  (`packages/cli/src/chat/tui/state/attachedTask.ts`): a one-member
  interface with one producer, but it is the structural parameter
  `readToolEditPreview` takes.
- **`ClipboardRead`'s sentinels**
  (`packages/cli/src/chat/tui/input/clipboardImage.ts`): the readers say
  what they found and `attachClipboardImage` words it once; moving the
  sentences into each platform reader spreads the wording.
- **`ConfirmCardHintOptions.grant`**
  (`packages/cli/src/chat/tui/modals/ConfirmCardState.ts`): optional and
  nullable, but making it required passes a grant to the plan card; whether
  one can be offered there was not established.
- **`CliGlobalArgs`** (`packages/cli/src/runtime/platform/cliContext.ts`):
  its one production producer sets every field, but seven fixtures pass one
  or two; required fields would add a fixture helper for six removed
  `=== true`.
- **`staticTranscriptRowBudget`'s `undefined`**
  (`packages/cli/src/chat/tui/appLayout.ts`): it is the "no cap" a scoped
  transcript needs, so its caller's `?? 0` stays.
- **`InitSummary.model`, `.outputFormat` and `.warning.model`**
  (`packages/cli/src/commands/init.ts`), **`CliHistoryEntry.inputBasename`
  and `CliHistoryConversation.messageCount`**: derivable or unread, but
  each is a field of a command's `--output-format json` output.

### Desktop

- **`readRememberedDesktopProjects`**
  (`packages/desktop/src/main/desktopProjects.ts`): re-copies three of the
  four fields `partitionFolders` answered, but returning the partition
  would expose `kept`, which only the write-back reads.
- **`DesktopProject.key`** (the same file): repeats `roots.storage`, with
  about eighteen readers and no logic removed.
- **`DesktopWindowLifecycleWiring`**
  (`packages/desktop/src/main/desktopWindowLifecycle.ts`): a five-member
  port with one producer; inlining it saves about ten lines and loses the
  module that names what the window's lifecycle listens to.
- **`DesktopWindowHooks`** (`packages/desktop/src/main/desktopWindows.ts`):
  one method through three layers; passing the function saves about five
  lines and loses the name of what the process lends a window.
- **`DESKTOP_MAIN_COMMANDS`**
  (`packages/desktop/src/shared/desktopCommandSurface.ts`): repeats the
  keys of the table that implements them
  (`packages/desktop/src/main/desktopShellIpc.ts`), but routes built from
  `Object.keys` lose the id type, so the cast costs what the list does.
- **`CommandPaletteEntry`**
  (`packages/desktop/src/renderer/desktopCommandPalette.ts`): built field
  by field from a palette entry to rename one field; a rest spread saves
  three lines and hides which fields the palette reads.
- **`DesktopShellState.sidebarCollapsed` and `sidebarWidth`**
  (`packages/desktop/src/shared/desktopShellState.ts`): stored per project
  although the sidebar belongs to the window; a behavior and stored state
  decision with no line to delete.
- **`ShellSidebarCallbacks.onRenameProject` and `.onCloseRename`**
  (`packages/desktop/src/renderer/desktopShell.ts`): the design harness
  omits both; requiring them adds two no-op lines to remove two `?`.
- **`createEditorFileNotice().report(path | undefined, action)`**
  (`packages/desktop/src/renderer/editorFileNotice.ts`): `path` is absent
  exactly for `'load'`, but two functions add as many lines as the two
  guards they remove.
- **`readDesktopLogSnapshot`'s optional `workspaceRoot`**
  (`packages/desktop/src/main/desktopAppLog.ts`) and
  **`DesktopLogLine.fiberId`**: four lines for the first, and the second is
  part of a documented output.
