# One owner per fact in the app, llm and hosts: open items

Date: 2026-12-04
Status: proposed
Origin: the scheduled ownership sweep, which looks for a name format, a
capability or a decision written at several sites. This note covers its runs
of 2026-11-27 and 2026-12-04 and replaces their two notes, whose text is in
git history.

## Open

1. **`provides` words are built in one file and read in another.**
   `contributions` in `packages/harness/src/tools/nativePlugins.ts` writes
   `<word>:<name>`; the native entry's `CONTRIBUTION` pattern,
   `PROVIDES_WORDS` and `describeProvides`
   (`packages/harness/src/common/plugins/nativeEntry.ts`) read it. One
   builder beside `NAMED_KINDS` closes it.
2. **The Anthropic codec narrows a taken image's type twice.** It asks
   `takesImageInput` and then `Schema.is(ImageMimeTypeSchema)` only to give
   the SDK its literal type (`packages/llm/src/api/anthropicMessages.ts`). A
   row of the protocol table typed by protocol would let the table answer
   with the narrowed type; that is a generic over the table for one caller,
   so it waits for a second.
3. **A desktop project stores two values derived from its roots.**
   `DesktopProjectFacts` (`packages/desktop/src/main/desktopProjects.ts`)
   holds `key` (`roots.storage`) and `display`
   (`projectDisplayOf(roots.storage, roots.workspace)`) beside `roots`;
   `display.key` is a third copy of the storage root, and the host snapshot
   derives the same record again
   (`packages/texra/src/controllers/session/hostSnapshotSource.ts`). Main
   reads `display` only for its name
   (`packages/desktop/src/main/desktopHostRequests.ts`,
   `packages/desktop/src/main/desktopAttention.ts`,
   `packages/desktop/src/main/desktopWindowTitle.ts`). Dropping it trades one
   field for three calls of a pure function, and `key` is the map key of
   some twenty reads, so neither was worth a commit alone; take it with
   other work in that file.
4. **An image the history holds is not asked about again after a model
   switch.** `storedMediaParts`
   (`packages/harness/src/agent/runtime/run/mediaInput.ts`) asks the
   protocol table (`packages/llm/src/protocol.ts`) when a message or a
   result enters the history; a later switch to another protocol replays
   those parts as they are
   (`packages/harness/src/agent/runtime/providerMessages.ts`). So a
   multi-frame GIF an Anthropic turn took fails the next Responses turn in
   its codec, as a HEIC a Google turn took fails an Anthropic one. That
   module is the one place every request's bytes enter, but a part replaced
   there would no longer match its rows for the recorded request check
   (`packages/harness/src/agent/runtime/run/recordedRequest.ts`). It needs a
   design for which of the two gives way.

## Checked and left

- **`ApprovalGrants.limit` as a boolean.** It is
  `Schema.optional(ApprovalPolicyLimitSchema)`, the one literal `'ask'`
  (`packages/harness/src/shared/approvalBypassKind.ts`): present means the
  launch narrowed its run to Ask. It is a field of stored grants rows, so a
  boolean takes a row version and buys only the name.
- **`LaunchApproval` (`'autoApprove' | 'ask'`) as a second spelling of
  `ApprovalPolicy` (`'yolo' | 'ask'`).** It is not one: an auto-approve
  launch turns the run's grants on and leaves its policy the project's, so a
  question or a retry past the automatic attempts still goes to a person
  (`decideApproval`, `packages/harness/src/shared/approvalPolicy.ts`), and
  the composer has a third choice, follow the project's
  (`packages/texra/src/shared/session/surface.ts`).
- **Prose that names a format** (`own:<name>` in the `program` tool's
  description, `loaded as <plugin>:<name>` in the trust review,
  `builtIn:<name>` in a setting's description): text for a reader, not a
  build of the name.
- **`plugin:<name>` and `mcp:<server>` plugin ids** have one builder each
  (`installedPluginId`, `mcpPluginId`) and nothing cuts them.
- **A colon in a plugin's name** cannot happen: the manifest's name is a
  skill name (`packages/harness/src/common/plugins/pluginManifest.ts`), so
  splitting a qualified name at its first colon is exact.
- **One stream for "what routes a model changed".** The predicate is
  already one function, `routedApiKeyProvider`
  (`packages/llm/src/providers/apiProviders.ts`). What repeats is the merge
  of two signals, and the two sites subscribe differently on purpose: the
  host snapshot subscribes before its first read (`subscribeAppSignal`) and
  also follows the complement. A shared stream would serve one of them.
- **One program for both GUI hosts' "show a run's file".** The extension
  opens a TeX file in its editor, builds through LaTeX Workshop and shows a
  missing file as a notice
  (`packages/extension/src/frontend/latex/openBuild.ts`); the desktop fails
  a missing file and shows the PDF in its workbench
  (`packages/desktop/src/main/desktopPreviewHost.ts`). The shared part is an
  existence check and `isLatexFile`; a program over four host steps adds a
  port bigger than what it shares.
- **The three hosts' `texraProcessLayer` calls**: each passes only what it
  decides (its name, log floor, usage-log stamp, resources path).
- **The CLI's update check and the desktop's** share `runDailyUpdateCheck`
  (`packages/texra/src/utils/system/updateCheck.ts`); what differs (npm or a
  GitHub release, a printed hint or a dialog) is the host's.
- **The extension's PATH extension**
  (`packages/extension/src/frontend/setup.ts`) is for other extensions'
  child processes, which the process's `CommandDirs` does not reach; the
  desktop's login-shell read is for a Dock launch. Neither copies the other.
- **The per-plan and per-protocol tables of `packages/llm/src`**
  (`PLAN_QUOTA_SOURCES`, `PLAN_LIMITS`, `PROTOCOL_API_NAMES`,
  `EVIDENCE_PROTOCOL`) are each keyed and compile-checked once.
