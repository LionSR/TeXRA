# One owner per fact: what the 2026-12-04 ownership sweep left open

Date: 2026-12-04
Status: proposed

## Names and capabilities

The problem: a name format, a prefix or a capability table was written or
read at several sites, each with its own literal or pattern.

Landed, one commit each:

- `<plugin>:<name>` is built by `qualifiedName` and split by
  `splitQualifiedName` (`packages/harness/src/shared/schemas/skillName.ts`):
  the program reader, the skill loader, the plugin agent reader,
  `programOrigin` and `QualifiedSkillNameSchema` read them.
- The `builtIn:` specifier is `scriptModuleSpecifier` and
  `ScriptModuleSpecifierSchema` (`packages/harness/src/shared/schemas/runRecords.ts`):
  the step's module table, a listed program's import, `describeTool` and
  the goal strategy setting read them.
- "The run has saved steps" is `hasSavedSteps`
  (`packages/harness/src/shared/session/sessionView.ts`), read by
  `acceptsFollowUp`, `runActions` and the app's `runStatusKey`.
- Fix: the protocol table (`packages/llm/src/protocol.ts`) decides which
  images a turn takes, its types and Responses' still-GIF rule;
  `takesImageType` answers before the bytes are read and `takesImageInput`
  with them. The three codecs and `storedMediaPart` read it, so a
  multi-frame GIF on Responses is a skipped attachment, not a failed turn.
- `mcp__<server>__<tool>` is joined, split and matched as a wildcard in
  `packages/harness/src/shared/tools/toolDisplayName.ts` alone
  (`MCP_NAME_SEPARATOR`, `joinMcpToolName`, `isMcpServerWildcard`).
- A plugin's MCP server name is `pluginServerName`
  (`packages/harness/src/common/plugins/pluginManifest.ts`), and the trust
  review strips the prefix it builds instead of matching `/^plugin_[^_]+_/`.

Open:

1. **An image the history holds is not asked about again after a model
   switch.** `storedMediaPart` asks the table when a message or a result
   enters the history; a later switch to another protocol replays those
   parts as they are (`providerMessages`,
   `packages/harness/src/agent/runtime/providerMessages.ts:346`), so a
   multi-frame GIF an Anthropic turn took still fails the next Responses
   turn in its codec, as a HEIC a Google turn took fails an Anthropic one.
   The resolution there is the one place every request's bytes enter, but
   a part replaced there would no longer match its rows for the recorded
   request check (`packages/harness/src/agent/runtime/run/recordedRequest.ts`).
2. **The Anthropic codec narrows the taken type twice.** It asks
   `takesImageInput` and then `Schema.is(ImageMimeTypeSchema)` only to give
   the SDK its literal type (`packages/llm/src/api/anthropicMessages.ts:78`).
   A row typed by protocol would let the table answer with the narrowed
   type; that is a generic over the table for one caller.
3. **`provides` words are built in one file and read in another.**
   `contributions` writes `<word>:<name>`
   (`packages/harness/src/tools/nativePlugins.ts:247`); the native entry's
   `CONTRIBUTION` pattern, `PROVIDES_WORDS` and `describeProvides`
   (`packages/harness/src/common/plugins/nativeEntry.ts:74`) read it. One
   builder beside `NAMED_KINDS` would close it; left as one cross-file
   builder.

Changes a reviewer should see:

- The Google codec now refuses an image type outside its row (anything but
  PNG, JPEG, WEBP, GIF, HEIC, HEIF, BMP and TIFF) before the request. The
  harness never offers one, so only a direct `@texra-ai/llm` caller sees it.
- The Anthropic codec reads an image's type lowercased, as the table does.
- A follow-up's attachment is read before its type is refused, so a missing
  file of an unsupported type reports the read, not the type.
- `takesImageInput` takes the image (`{ mimeType, base64 }`), and
  `takesImageType` is new: both on the llm package's public surface.

Checked and left:

- **Prose that names a format** (`own:<name>` in the `program` tool's
  description, `ProgramTool.ts:54`; `loaded as <plugin>:<name>` in the
  trust review, `pluginTrust.ts:150`; `builtIn:<name>` in the setting's
  description, `stateSettings.ts:179`): text for a reader, not a build.
- **`plugin:<name>` and `mcp:<server>` plugin ids** already have one
  builder each (`installedPluginId`, `mcpPluginId`) and nothing cuts them.
- **`claude:<tool>`** (`packages/texra/src/tools/agentCli/claudeAgentShared.ts:202`)
  is read only by the display's generic namespace cut.
- **A colon in a plugin's name** cannot happen: the manifest's name is a
  skill name (`pluginManifest.ts:531`), so splitting a qualified name at
  its first colon is exact.

## App, llm and host decisions

Scope: `packages/texra/src` outside `ui/`, `packages/llm/src`, and the
composition code of the three hosts (runtime, platform, commands, the
desktop main process), on `main` at `33b4198`. Session composition, the
plugin-qualified names, the saved-steps predicate and the codecs' image
types belong to the other two workers of the sweep.

### Landed

In the session-composition PR of the same run:

- The host snapshot keeps the credential answer once: `setup.ready`
  (`packages/texra/src/controllers/session/hostSnapshotSource.ts`), where a
  separate `credential` input repeated it.
- The host snapshot source takes the window's `roots` once, where it took
  `root` (`roots.workspace`) and `stores` (`roots`) from its one caller.

### Open

1. **`texra config` decides "a terminal" by its own two checks**
   (`packages/cli/src/commands/config.ts`), where `chat`, `setup`, `init`,
   `resume` and bare `texra` read `interactiveTerminalFailure`
   (`packages/cli/src/runtime/terminal/terminalRequirements.ts`). They
   disagree: on a TTY with `TERM=dumb` the bare command routes to the view,
   which refuses with a usage error (exit 2), where its own comment says it
   prints the configuration. The fix reads the shared predicate in both
   branches, with one regression test (bare `config` on a TTY with
   `TERM=dumb` exits 0). Written and verified on 2026-12-04 but left for the
   UI-and-CLI sweep, which owns `packages/cli/src/commands/`.

2. **A desktop project stores two values derived from its roots.**
   `DesktopProjectFacts` (`packages/desktop/src/main/desktopProjects.ts:49`)
   holds `key` (`roots.storage`) and `display`
   (`projectDisplayOf(roots.storage, roots.workspace)`, line 244) beside
   `roots`; `display.key` is a third copy of the storage root, and the
   window's snapshot derives the same record again
   (`packages/texra/src/controllers/session/openGuiWindow.ts:273`). Main
   reads `display` only for its name (`desktopHostRequests.ts:46`,
   `desktopAttention.ts:156`, `desktopWindowTitle.ts:25`). Dropping it trades
   one field for three calls of a pure function, and `key` is the map key of
   some twenty reads, so neither is worth a commit alone.
3. **The enable-a-model catalog is built twice.** The Models tab lists
   `enableableModels()` filtered to `MODEL_SELECTION_SOURCES` and grouped by
   provider (`packages/texra/src/controllers/settingsView/modelSelection.ts:110`);
   `texra models enabled` and the terminal's `/models` list every
   `enableableModels()` row, enabled first, then by label
   (`packages/cli/src/runtime/models/enabledModels.ts:48`). One list changes
   the CLI's output (rows outside the tab's sources drop out), and `texra
   models enabled` is tab-separated output scripts read.
4. **`texra models enabled` reads the selection twice**
   (`packages/cli/src/commands/models.ts:126`): `listCliEnabledModelCatalog`
   reads it for the rows' `enabled` flags, and the command reads it again
   for the JSON `enabled` list in stored order. Returning both from one read
   changes `listCliEnabledModelCatalog`'s shape for its other caller, the
   `/models` form.
5. **The `texra doctor` telemetry hint names the global config file by a
   literal path** (`packages/cli/src/runtime/doctor.ts:271`,
   `~/.texra/v1/global-storage/config.json`), where
   `resolveGlobalStoragePath` (`packages/harness/src/platform/defaults/workspaceStorage.ts:69`)
   owns the layout. Reading it there prints the expanded storage root in
   place of `~`, a change in what the user sees.

### Checked and left

- **`ApprovalGrants.limit` as a boolean** (item 1 of
  `2026-11-27-ownership-left-open.md`): unchanged. It is still
  `Schema.optional(ApprovalPolicyLimitSchema)`, a field of stored grants
  rows, so a boolean takes a row version and buys only the name.
- **"A change to what routes a model"** (item 3 of
  `2026-12-03-layer-audit-left-open.md`): the predicate is already one
  function, `routedApiKeyProvider` (`packages/llm/src/providers/apiProviders.ts:67`),
  read by the terminal (`packages/cli/src/chat/tui/modelConnection.ts`), the
  host snapshot and the settings view. What repeats is the merge of two
  signals, and the two sites subscribe differently on purpose: the snapshot
  subscribes before its first read (`subscribeAppSignal`) and also follows
  the complement (a non-key secret reloads only the credential). A shared
  stream would serve one of them.
- **Both GUI hosts ordering "show a run's file"** (item 5 of
  `2026-11-30-responsibility-audit-left-open.md`): the extension opens a
  TeX file in its editor, builds a workspace file through LaTeX Workshop and
  shows a missing file as a notice; the desktop fails a missing file as
  `HostFailed` and shows the PDF in its workbench
  (`packages/extension/src/frontend/latex/openBuild.ts`,
  `packages/desktop/src/main/desktopPreviewHost.ts`). The shared part is an
  existence check and `isLatexFile`; a program over four host steps would
  add a port bigger than what it shares.
- Items 1, 2 and 4 of the 2026-11-30 note are outside this scope (the
  harness and the terminal UI).
- **The three hosts' `texraProcessLayer` calls**: each passes only what it
  decides (its name, log floor, usage-log stamp, resources path); the
  storage root, credential store, command directories and plugins are the
  app's.
- **The CLI's update check and the desktop's** share
  `runDailyUpdateCheck` (`packages/texra/src/utils/system/updateCheck.ts`);
  what differs (npm or a GitHub release, a printed hint or a dialog) is the
  host's.
- **The extension's PATH extension** (`packages/extension/src/frontend/setup.ts`)
  is for other extensions' child processes, which the process's
  `CommandDirs` does not reach; the desktop's login-shell read is for a
  Dock launch. Neither is a second copy of the other.
- **The use-own-key retry**: every host binds the one
  `ProgressApiKeyRetryController` and supplies only its prompt.
- **`packages/llm/src`**: the per-plan and per-protocol tables are each
  keyed and compile-checked once (`PLAN_QUOTA_SOURCES`, `PLAN_LIMITS`,
  `PROTOCOL_API_NAMES`, `EVIDENCE_PROTOCOL`); the two literal sets the
  fact-spread check pairs (`message.ts` image detail and `turn.ts` effort
  levels) are different vocabularies.
