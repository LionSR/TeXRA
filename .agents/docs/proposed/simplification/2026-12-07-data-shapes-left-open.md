# Data shapes the 2026-12-07 audit verified and did not land

Date: 2026-12-07
Status: proposed
Origin: the 2026-12-07 scheduled data-structure audit, read on `main` at
`ef400ae`. Its PR lists what landed, four of them open items of earlier
notes: the plugin process layer's `drain` and the missing
`reprobeOnSecrets` producer (`2026-11-30-data-shapes-left-open.md` item 1),
`FactKind.fork` (the same note, item 2) and the two card notes that never
render (`2026-11-29-data-shapes-left-open.md` item 3). Three read-only scans
covered the harness and llm, the app, and the four hosts; they returned
twenty-one candidates, of which eleven landed and the rest are below. Each
was checked against its producers and readers and held back for the reason
given.

## 1. A continuation anchor stores a count its fingerprint already fixes

`ResponsesAnchorSchema.coveredItems` and the Google anchor's `coveredSteps`
(`packages/llm/src/message.ts`): each is a function of the prefix that
`coveredMessages` and `prefixFingerprint` already pin, and its one reader
compares it with a recomputation
(`packages/llm/src/api/openaiResponsesLower.ts`,
`packages/llm/src/api/googleInteractions.ts`, which lowers the whole prefix
to take a length). Deleting both removes `coveredItemCount` and the Google
prefix lowering, about 35 lines in three files and one fixture.

Held back: the anchor is stored in run history
(`packages/harness/src/shared/schemas/storedTurn.ts`) and `Continuation` is
on the llm entry. The count is also a second check against a change to the
lowering that forgets the fingerprint's domain version, and the Google
lowering can fail on its own. It closes the cheaper-step-counter item of the
earlier Google note by deletion; the owner says whether one check is enough.

## 2. The chat's `SessionMeta` holds two process constants

`packages/cli/src/chat/tui/state/cliState.ts`: `cwd` and `version` are set
once from the `CliContext` (`packages/cli/src/chat/tui/runChatTui.tsx`),
`defaultSessionMeta` exists to carry `version` across a new conversation and
drops `cwd`, and the scrollback's header item
(`packages/cli/src/chat/tui/panes/staticTranscriptRing.ts`) stores the whole
meta, the launch's system text included, to read those two.

Proposed: both read from the chat's process (`chatProcess.ts`), the two
fields and the header item's `meta` gone. About 20 lines in five files.

Held back: `advanceScrollback` takes the meta, and how it compares one to
decide a header repaint was not read.

Landed 2026-12-08: `advanceScrollback` compares no meta (it inserts the
header once). The two facts are `ChatProcessFacts`, given to
`chatScrollback` once and stored on the header item in place of the meta;
`defaultSessionMeta` is gone.

## 3. `ExecEnd`'s `NoExit.why` has two values no reader tells apart

`packages/harness/src/utils/system/execUtils.ts`: `'spawn' | 'signal' |
'read'`, of which the three readers test `'spawn'` alone
(`packages/harness/src/tools/grep.ts`,
`packages/texra/src/tools/agentCli/codexConfig.ts`,
`packages/texra/src/utils/system/toolChecks.ts`), behind an internal
`Outcome` union that restates `ExecEnd` with six tags.

Held back: `ExecEnd` is on the `./node` surface. Take it with
`ExecResult.success`, which is the same type's open item.

Landed 2026-12-08: a failed start is its own case, `NotStarted`, and
`NoExit` carries no reason (its `stderr` says which). `ExecResult.success`
is still open.

## 4. Smaller, each under ten lines

- `SubscriptionOAuthPolicy.notSignedInMessage`
  (`packages/llm/src/oauth/subscriptionCoordinator.ts`) is the same sentence
  over each policy's `loopback.displayName`. Landed 2026-12-08: the
  coordinator writes it from the name.
- `LeanServerInfo`'s error case
  (`packages/texra/src/tools/lean/leanServerInfo.ts`) renames
  `ServerEnd.message` to `errorMessage`; spreading the end instead would
  carry its `cause` into the listing. Closed 2026-12-09: no line comes out.
- `HostSnapshot.setup.ready`
  (`packages/texra/src/shared/session/hostSnapshot.ts`) crosses the bridge
  and is read only by its producer
  (`packages/texra/src/controllers/session/hostSnapshotSource.ts`).
  Closed 2026-12-09: the welcome page's Models band reads it.
- "Set API key" has two spellings in `host.request`
  (`packages/texra/src/shared/session/hostRequest.ts`): the banner's
  `action: 'set'` and onboarding's `setApiKey`; one case comes out at an
  equal line count. Landed 2026-12-09: the banner sends onboarding's
  `setApiKey`, and its guide button is `openKeyGuide`.
- The `read_error` to `source_error` promotion
  (`packages/harness/src/skills/loadSkills.ts`) tests a severity and a path
  that its two producers always set.

## 5. Checked and refused

- `buildPluginRows`
  (`packages/texra/src/controllers/settingsView/pluginRows.ts`) copies
  thirteen fields of a plugin listing, but the settings view's outbound
  message is not encoded on send, so passing the listing whole would post
  its path, trust record and hooks to the webview.
- `ApprovalSurface.staged` landed as the preview alone; sharing the queue
  with the web panels is still the refused
  `UI-cli-approvals-with-web-request-panels`.
- `DoctorReport.ok`, `CliHistoryEntry.inputBasename` and
  `CliHistoryConversation.messageCount`
  (`packages/cli/src/commands/`): derivable, but each is a field of the
  command's JSON output.
- `DesktopStartupMessage.draining`: a nullable one-field struct that states
  three states.
- `WorkbenchTab` as a union on `kind`
  (`packages/desktop/src/shared/desktopShellState.ts`): re-read; its `dirty`
  is already gone, and the pane table still takes the whole tab, so the
  union still needs the typed pane table first.

## Still open from earlier notes

The same morning's sweep (`2026-12-07-unread-fields-left-open.md`) landed
`Run.redirectedFrom`, `ObservationPolicy`, `SessionCloseReport` and
`InputPart.detail`, and lists what it held back. What remains:

`2026-12-06-data-shapes-left-open.md` items 1 and 3 to 5;
`2026-12-05-data-shapes-left-open.md` items 2 and 3;
`2026-12-03-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 4 and 5;
`2026-11-28-data-shapes-left-open.md` item 6;
`2026-11-25-data-shapes-left-open.md` item 3; `ExecResult.success`;
`ToolFileAttachment`'s `bytes` beside `digest` as one `content` union
(`2026-11-18-data-shapes-left-open.md`).
