# The largest design problems: what the 2026-12-02 evening sweep left open

Date: 2026-12-02
Status: proposed

## Approvals and requests

The part over how a run asks a person and what it may do unasked: the
request set (`packages/harness/src/shared/schemas/request.ts`), opening and
answering requests (`packages/harness/src/agent/runtime/requests.ts`), the
tool guard (`packages/harness/src/agent/runtime/loop/toolGuard.ts`), a
run's grants (`packages/harness/src/agent/runtime/runGrants.ts`) and the
session's request handling
(`packages/harness/src/controllers/session/SessionRequests.ts`). The
problem it looked for is a fact about a request or a grant decided in two
places. Landed:

- The policy's reading for an operation is `operationPermission`
  (`requests.ts`), an Effect over the owners `workAutoApproved` already
  reads, answering with the policy's own `ApprovalDecision`. It was a
  member bolted onto the `Approvals` service at the composition root
  (`ApprovalsWithPermission`, built by `sessionPermission`) that answered
  `'ask'` for the policy's `'present'`. The guard's one-caller
  `askCommandApproval` is part of `commandApproval`.
- `liveToolGates` no longer returns the policy its one caller dropped.
- What only the session's request handler reads (`narrows`, `policyEdit`,
  `setPolicy`, `writeRejection`) is file-local there; `setPolicy` lost its
  pass-through `decide`; a decision reads its pending request once.
- `runApprovalQueue.ts`, which holds no queue, is `runGrants.ts`.

Open, in the order worth taking:

1. **A person's answer to a request of a run nobody drives is held in
   memory to land after the activation.** `RunRegistry` keeps a map of
   held answers (`holdAnswer`, `takeAnswers`, `dropAnswer`,
   `packages/harness/src/agent/runtime/runRegistry.ts:269-286`); the
   handler holds, resumes, waits for the opening and drops it again on
   every way out (`SessionRequests.ts:272-292`); the activation writes the
   held answers behind `run.activate` (`loop/runLoop.ts:207`), and the
   activation transaction filters them out of its cancellations
   (`packages/harness/src/agent/runtime/makeRunHistory.ts:347`). All of it
   exists because a resumed call takes only an answer decided after the
   run's latest activation (`resumedAttempt`,
   `packages/harness/src/shared/session/inFlight.ts:400`). Proposed: the
   handler commits the person's `request.decided` at once, as it does for a
   held run, and `resumedAttempt` takes a non-cancel answer decided after
   the request opened and while no lifecycle read it, so the map, the
   activation's answered rows and the cancellation filter go. It needs a
   decision first: today an answer committed during an earlier lifecycle
   that no call acted on is dropped and the call asks again, and the new
   rule would act on it.
2. **A hook's `allow` is denied on a host that cannot prompt.**
   `decideApproval` (`requests.ts:118`) returns the no-prompt denial
   (`:139`) before it reads a hook's `allow` (`:143`), so under `ask` a
   `PreToolUse` hook that allowed a call still denies it in a headless run,
   though the function's comment says a hook's `allow` answers what is
   left. Either the comment or the order is wrong; which one is a policy
   decision, and changing the order changes which calls run headless.
3. **A retry's `credentialFailure` only picks a denial's words.** It is
   computed from the payload (`credentialSwitch !== null`, `requests.ts`
   `answerFor`) and read once in `decideApproval` (`:124`): under `yolo`
   or with no prompt it chooses between two deny reasons, and under `ask`
   with a prompt both cases present. A field that selects a message is a
   message. Dropping it changes the reason a headless or `yolo` run's
   failed retry records, so it waits for an owner who wants that wording.
4. **The surfaces' answer table restates the harness's without its
   types.** `REQUEST_ACTIONS`
   (`packages/texra/src/shared/session/surfaceDecision.ts:64`) gives each
   kind its `y` decision and decline, and is checked only against the kind
   list; nothing ties a `y` to the answers `REQUEST_ANSWERS` lets that kind
   take (`DecisionOf<K>`). Tightening its `satisfies` to `DecisionOf<K>`
   per key would make a drift a compile error. It touches the module
   every surface's request card reads, outside this sweep's area.
   Landed 2026-12-03: each kind's keys are checked against its
   `DecisionOf<K>` in the table's `satisfies`.
5. **Still open from 2026-12-01:** a background child's receipt says
   `user-approved` for a delegation nobody was asked about
   (`packages/harness/src/agent/runtime/delegation/AgentTool.ts:519`).
   It changes what the model reads back.

Checked and left:

- `answerFor`'s switch over the payload kind (`requests.ts:289`) beside
  `operationOf`'s (`:213`). Reading "is it an operation" from the resolved
  operation would delete the switch, but a `bash` request opened without
  its operation would then ask as a question rather than as a person's
  operation; the guard always names one, so the switch stays as the
  stated rule.
- The three callers of `operationPermission` that open a request when it
  presents (the guard, the tool edit, plugin trust) and the proposal flow.
  Folding "allow unasked, deny without a row, else open" into
  `CallRequests.open` would change stored rows: a request the policy
  answers at the door writes `request.opened` and `request.decided`, while
  an operation the policy allows beforehand writes none. `openRequest`
  re-reading the policy after `operationPermission` presented is not
  redundant: a grant turned on between the two reads answers the request
  as it opens.
- `decideRequest` beside `Approvals.decideUnder`: both check that the
  request is open and append its decision, but `decideUnder` also writes
  the grant's rows in the same transaction, and routing a plain decision
  through it would add a grants read to every decision.
- `requestAnswerer.ts` checking `answerMismatch` before the session checks
  it again: the first turns a handler's unusable answer into a denial, so
  the session's rejection never starts the twelve retries.
- `ApprovalGrants.limit` as a one-value flag: recorded on 2026-11-27 and
  2026-11-28, still a row-version change for a name.

## The transcript row model

The problem this part of the sweep fixed: facts the row model holds that a
reader decided again, and facts the rows carry or the working state keeps
that nothing reads. What landed: the transcript work carries what its rows
read of the run (`TranscriptContext` and `RowRunFacts` gone); `isFinalRow`
decides each kind once; a cut call's note is its row model's error
(`CUT_BY_RUN_END_NOTE` no longer exported from `./transcript`); rows drop
`messageType`; `TranscriptText` drops `oneLine` and `lineCount`;
`thinkingActive` reads the newest thinking row from the rows
(`thinkingRowId` gone); a tool row's withheld output says whether the row
already paints it (`ToolOutputSuppression` gone).

### Open

1. **Every row carries the view's debug flag as `verbose`.** `open` stamps
   `verbose: d.debug` on every row
   (`packages/harness/src/shared/session/transcriptState.ts:249`), while
   `SessionView.debug` says the flag is "never stamped onto a row"
   (`packages/harness/src/shared/session/sessionView.ts:334`). Its one
   reader is the web's plain log line
   (`packages/texra/src/ui/progress/formatters/logFormatters/messageFormatters.ts:188`),
   which shows a level column in debug mode. Proposed: the formatter reads
   the view's `debug` and `TranscriptRowBase.verbose` goes. The web
   formatters take a row and the host's tools (`formatLogEntry`), not the
   view, so the flag needs a path into them first; that is the UI sweep's
   code.
2. **`TranscriptText` is a one-field wrapper.** After its measures went it
   holds `full` alone, and every reader writes `.full`. It stays an object
   because the terminal keys its sanitized copies by the text object
   (`SAFE_TEXT_CACHE`,
   `packages/cli/src/chat/tui/render/transcriptRowLines.ts:33`), which a
   string cannot be in a `WeakMap`. Proposed: rows carry strings, and the
   terminal sanitizes per paint or keys a bounded cache by row id. A public
   `./transcript` change across about forty reads; it needs the terminal's
   paint cost measured first.
3. **A resumed call's card reads final while it runs.** A `tool.start` that
   reopens a card the run's end cut keeps its envelope's `finalSeqNo`
   (`packages/harness/src/shared/session/transcriptUpdate.ts:152`), so
   `isFinalRow` (`packages/harness/src/shared/transcript/transcriptRow.ts:252`)
   answers true for an in-progress card and the view's `finalRows` prefix
   covers it; an append-only scrollback has already printed it as cut and
   never shows the resumed call. Proposed: the reopen drops `finalSeqNo`
   (the card finishes again on its result). That changes what the terminal
   prints on a resume, so it needs a check of the scrollback's flush
   (`packages/cli/src/chat/tui/state/transcript.ts:52`) first.
4. **The run's latest line reads a tool card's summary off its log.**
   `operationalLatestLine` calls `toolCallTexts(row.log).headerSummary`
   (`packages/harness/src/shared/session/sessionViewUpdate.ts:564`) on every
   update for each tool row it walks, a reading `toolRowModel` already made
   for the row. The row's `model.headerPreview` is not the same text (a
   bash call's description leads it, a summary is cut where it quotes
   output), so reading it would change the line hosts show under a script
   run. Proposed: decide whether the latest line should be the header
   preview; if so, read it and drop the second `toolCallTexts`.
5. **A script call's error detail reads the error off its log.**
   `callView` takes `toolCallTexts(row.log).errorText`
   (`packages/harness/src/shared/transcript/scriptStage.ts:235`) where the
   row model has `errorPreview`. They differ on a call the user rejected
   with feedback (the model leaves its error out), so the stage would stop
   showing the rejection text. Proposed with item 4: one reading of a call's
   error for the card and the stage.
6. **The conversation formatter has five options for two callers.**
   `ConversationFormatOptions`
   (`packages/harness/src/shared/transcript/conversationFormat.ts:20`) is
   passed by the executions endpoint (both limits, markers with input,
   reasoning shown) and by the terminal's history
   (`packages/cli/src/runtime/history/conversationFormat.ts:60`: no limits,
   input and reasoning hidden, markers by scope). `includeToolUseInput` and
   `hideProviderReasoning` always flip together. Proposed: one option that
   says whom the text is for, beside the limits. A `./host` public change.
   Landed 2026-12-03: the reader is a file-local union, the endpoint's
   limits are constants, and `formatConversationMessage` takes
   `{ markToolCalls }`.

### Checked and left

- **`finishedToolCalls` beside `isFinalRow`'s tool case**
  (`packages/harness/src/shared/session/sessionViewUpdate.ts:541`). Not
  the same predicate: a resumed card keeps its `finalSeqNo` (item 3), which
  `isFinalRow` counts and the tool count does not.
- **`dispatchSections` re-deriving which builder matched**
  (`holdsOutput`, `packages/harness/src/shared/transcript/toolRowSections.ts:577`)
  by tool name instead of by the entry that matched. An MCP tool whose
  name is edit-like matches the edit builder first and reads
  `rendered-by-sections` today; moving the test onto the entries would make
  it `replaced-by-diff`, which the full transcript prints differently.
- **`callCard` returning an array of at most one row**
  (`packages/harness/src/controllers/session/rowReader.ts`). Its one caller
  spreads it inside a `flatMap` beside the display rows, so an optional
  would add a branch there and delete none.
- **`SessionViewService` and `SessionViewAccess`.** Refused before
  (`.agents/docs/refuted-candidates.json`); nothing in this sweep changes
  the reason.

## Configuration and settings

The theme the sweep fixed: a setting fact with two owners. A state key's
slot nobody read, the telemetry row's fail-closed reading kept in its
reader, the absent default applied by the config provider and again by
`Settings`, a write channel widened to `Error`, a read-without-default
(`Settings.inspect`) superseded by the row's `invalidValue`, ten endpoint
keys spelled beside the rows that own them, the stored-key spelling built
in seven places, and a region toggle's provider spelled twice. What is left:

### 1. `ConfigProvider.inspect` serves one reader, which restates a scope rule

`ConfigProvider.inspect` (`packages/harness/src/shared/config/settings.ts:111`,
`packages/harness/src/platform/defaults/jsonConfigProvider.ts:117`) returns
VS Code's inspection shape, `globalValue` and `workspaceValue`, and its one
reader, the "prefer my subscription" write
(`packages/harness/src/model/subscriptionAccess.ts:57`), reads only
`workspaceValue` to decide its write target: a project that stores the
preference keeps it, everyone else writes the user file. That is a scope rule
for where a write lands, decided outside the config provider, and
`globalValue` is read only by two tests
(`src/test-kernel/tools/setup/ConfigTools.vitest.ts:46`,
`packages/harness/test/auth/CodexPreference.vitest.ts`).

Proposed: the rule becomes the provider's (a write target "wherever the key
is stored now, else the row's"), and `inspect` and `ConfigInspection` leave
the port and the schemas entry. Held back: the write is subscription
code, outside this sweep's charter, and the port is public
(`ConfigInspection` is exported from `@texra-ai/worldline/schemas`).

### 2. The sign-in provider still restates the old write channel

`SubscriptionProvider.setPreferSubscription`
(`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts:200`)
declares `ConfigWriteFailed | Error`, the union `Settings.set` declared
before this sweep named its two store failures
(`ConfigWriteFailed | StateWriteFailed`). It still compiles, since the wider
type accepts the narrower one. Proposed: name the two there, then the
sign-in's own union (item 3 of the 2026-11-30 evening note). Held back:
sign-in code, and the file is in open PR #15345.

### 3. `texra init` spells two stored keys and writes the file itself

Unchanged since the 2026-11-26 responsibility note (item 4):
`InitConfigShape` (`packages/cli/src/runtime/platform/initConfig.ts:22`)
spells `'texra.model'` and `'texra.outputFormat'`, and `writeInitConfig`
replaces the whole project file. The keys could now come from
`catalog.storedKey`, but the shape is the `init-config` JSON result's
`config` field, typed by those literals, and writing through `Settings.set`
would merge into an existing file rather than replace it under `--force`, a
behavior change for the CLI.

### 4. A settings-view placement names a snapshot that is never sent

`SettingSurfaces.settingsView` (`packages/texra/src/shared/settings/settingSurfaces.ts:75`)
names the snapshot rebroadcast after a write, but `profile` and `models`
(`packages/texra/src/shared/settingsView/settingsViewMessages.ts:87`) are no
derived snapshot: no `UPDATE_SETTINGS_SNAPSHOT` carries them, and for those
rows the value only says "this view may write it" (and gives the webview's
acknowledgement counter a key that never moves). Proposed: a placement says
whether the view writes the row and, apart from that, which derived snapshot
carries it. Held back: the reader that keys on it is the webview's number row
(`packages/texra/src/ui/settings/components/shared/stateSettingRows.ts`).

- **`subscriptionAccess.ts` still restates a setting write's error as
  `ConfigWriteFailed | Error`** (`packages/harness/src/model/subscriptionAccess.ts`).
  `Settings.set` now fails with `ConfigWriteFailed | StateWriteFailed`; the
  restated type compiles as it is and can follow, but the file is
  subscription code, which the sweep leaves to the owner.

### Checked and left

- `invalidatesModelOptions` on the coding-plan rows (2026-11-30 data
  structures note, item 2) and the `'ignored'` write result (2026-11-30 data
  shapes note, item 4) are unchanged and still wait on the CLI `/config`
  form, a UI file.
- `projectApprovalPolicy` and `effectiveApprovalPolicy`
  (`packages/cli/src/runtime/platform/cliContext.ts:526`, `:533`) forward to
  `Settings.getConfig` and to `??`; two of their callers are in the chat TUI.
- `booleanWithDefault` (`packages/harness/src/shared/state/providerSettings.ts`)
  has sixteen callers in the harness's rows beside ten spelled-out
  `decodingDefault(Schema.Boolean, …)` in the app's; one spelling either way
  is churn without a deleted element.
- `Settings.get` and `Settings.getConfig` share their decode
  (`classifyStored`) and differ only in where the invalid-value warning goes
  (the fiber's logger against the sink, for readers with no fiber); merging
  them would move those warnings.
- `Settings.defaultOf` and `catalog.defaultOf`: the first is the typed read a
  row's handle gives, the second the untyped one a generic UI iterating rows
  uses. Both have consumers.
- `ConfigStore.set` declares `Error` because `JsonStore.set` does; naming its
  failure is the JSON store's change, not the provider's.
- The approval policy's `invalidValue` (`ask`) differs from its default
  (`yolo`), so it is not a restated default.
