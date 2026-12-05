# The largest design problems: what the 2026-12-05 evening sweep left open

Date: 2026-12-05

Status: proposed

## Model options

The area: how the model catalog and a run's model options are computed
(`packages/harness/src/model/`, the binding side of
`packages/harness/src/agent/runtime/modelAccess/`, `packages/texra/src/model/`,
`packages/texra/src/shared/model/`) and the hosts' non-UI readers of the
options. Sign-in, credentials, plans and quotas were out of scope.

### Landed

- A run binds the model its config names: the `modelConfig` that
  `prepareAgentDefinition` returned and `agentRunLayer` carried to the first
  bind was the object the bind selects again, and is gone.
- `readModelOptions` reads its settings in place: the single-caller
  `buildAvailabilityContext` stage, its `ModelRouteContext` bag, the
  `routeFactsFor(settings, [])` copy and the `modelSource` helper are gone.
- `ModelVerdict.route` (host entry) is gone: no reader in any package read it.
- The bind's `reasoningOf` reads its config from the plan it takes, not a
  second argument equal to it.
- Run-model precedence is `RUN_MODEL_REASONS`' key order; the `rank` column
  that restated it is gone.
- The Models tab lists every enableable model: `MODEL_SELECTION_SOURCES`
  filtered nothing (every servable model's source is an API-key provider,
  held by the catalogue test in `src/test-kernel/model/ComputeModelOptions.vitest.ts`),
  and the ref-to-config `Map` returned each verdict's own `published`.
- `chooseLaunchModel` decides a launch's model itself; the single-caller
  `decideLaunchModel` and its interface are gone.
- `texra models show` reads the listed verdicts once (two reads became one,
  three became two) and checks the refusal on the verdict it words; its
  single-caller helpers moved from `packages/cli/src/runtime/models/modelAccess.ts`
  into the command. Catalog rows take `config.label`.
- `buildModelSelectionPage` raises its tagged errors instead of declaring a
  plain `Error` channel.

### Open

1. **The picker read lives in a setup-credential module.**
   `loadModelOptions` (`packages/texra/src/model/setupCredentialAccess.ts:86`)
   is the one row read for thirteen readers that have nothing to do with
   setup. It belongs beside `modelOptionsFrom` in
   `packages/texra/src/model/modelOptions.ts`, but five of its importers are
   terminal UI files (out of this sweep), and `chooseLaunchModel` (`:104`)
   must move with it, since `setupCredentialAccess.ts` already imports
   `modelOptions.ts`.
2. **Two launch-model choosers with different rules.** `chooseLaunchModel`
   (`packages/texra/src/model/setupCredentialAccess.ts:104`) matches a
   candidate to a row by its exact value and reads a row for every unlisted
   candidate; `selectAvailableDelegationModel`
   (`packages/harness/src/agent/runtime/delegation/delegationAvailability.ts:173`)
   matches by `modelRefOf` (`:212`) and reads only the parent's. One owner
   needs a decision on which rule a delegation takes.
3. **The ChatGPT subscription's models are listed by a special case that
   routes every registry model twice.** `listedModels`
   (`packages/harness/src/model/computeModelOptions.ts:573`) decides the
   route of every registry model when the ChatGPT plan is on (`:581`, `:586`)
   and `routeModels` decides the listed ones again. The general rule ("every
   model a signed-in session plan serves is listed") would also list the xAI
   subscription's models, which changes what a Grok subscriber's picker shows.
4. **`texra models enabled` reads the selection twice**
   (`packages/cli/src/commands/models.ts:221`, `:222`), item 4 of
   `2026-12-04-ownership-left-open.md` "## App, llm and host decisions".
   Returning both from one read changes `listCliEnabledModelCatalog`'s shape
   for the terminal's `/models` form, which is UI.
5. **`BoundModel.route` restates `RunRoute`**
   (`packages/harness/src/agent/runtime/modelAccess/ModelAccess.ts:52`).
   `RunRoute` (`packages/harness/src/model/reasoningLevel.ts`) is not
   exported from `@texra-ai/worldline/plugins`, where `BoundModel` is, so
   naming it would show an unexported type in the public report; exporting
   it is a new public name.
6. **`ModelSettings.kimiCodeKey`** (`packages/harness/src/model/modelSettings.ts:70`)
   exists so the option read can seed the Kimi Code key status it already
   read. It sits in the credential half of the settings read, out of scope.

### Checked and left

- **`UNAVAILABLE_REASON_BUILDERS`** (`computeModelOptions.ts`): its mapped
  type makes a kind's availability and its wording compile-checked together.
- **The per-provider `Effect.cached` key read** in `decideVerdicts`: a
  status map in its place needs a branch for a provider the map lacks, which
  cannot happen.
- **`modelPickerChanges(fields)`**: two callers, one each value; the
  settings tab following reasoning writes would reload its page on every
  level change.
- **`BindRequest.temperature`**: one caller (the helper call, `0`), but it
  is not derivable from `textOnly`: a text-only run samples at its model's
  own temperature.
- **`decideReasoning`**: four callers; it translates `RunRoute` to llm's
  route once.
- **`acceptSwitch`**: one caller, but it holds the switch rule beside
  `decideRoute`; inlining moves it into the layer and deletes nothing.
- **`isExpensiveModel`, `isFastFirstResponseModel`**: two callers each (the
  row's tooltip and the Models tab).

## Reading a session back

The cold reads and replays of the session view and run history: the
session's requests (`packages/harness/src/controllers/session/SessionRequests.ts`),
the cold view (`readSessionView.ts`, `SessionViewAccessShape.read`,
`packages/harness/src/shared/session/sessionViewService.ts`), the update
function (`sessionViewUpdate.ts`), the row reader (`rowReader.ts`) and the
SDK's readers (`packages/harness/src/effect/sessionReads.ts`,
`runHandle.ts`, `requestAnswerer.ts`). The problem looked for is the same
rows read or replayed twice for one operation, and a read that replays
more than its caller reads.

The open question of the 2026-12-04 note (item 1 of "The session view and
requests") is settled from the update function. A run read
(`read([runId])`) is the listing read plus the run's rows; the view skips
every one of those rows whose listing key it already holds at a newer or
equal commit (`sessionViewUpdate.ts:863`), and a row with no listing key
changes only the transcript (`:853`, `:858`). What a run read adds to a
listing read (`read([])`) is therefore: the run's transcript and the facts
read off it (latest line, tool calls, final rows); the pairs whose listing
key the store dropped (a decided request, a consumed follow-up), which
leave the same open requests and change no position; and the damage the
row reader meets in the run's history (`rowReader.ts:294`), which marks
the run unreadable for that read and every later one on the connection.
So `requests` are the same either way, and `actions` are the same except
for a run with a damaged history row the connection had not met: a run
read strands it (`runActions.ts:51`), a listing read does not.

Landed:

- A session request reads the view as of its call at most once
  (`Effect.cached`, `SessionRequests.ts:461`), for the gate and the
  handler: a decision with a grant read the log twice. `Session.deleteRuns`
  (`sessionReads.ts:135`) and the open's leftover sweep
  (`sweepLeftoverRuns.ts:25`) hand the listing they picked their runs from
  to each `run.delete` (`SessionRequestsShape.request`'s `listed`): one
  cold read for N runs, where there were N+1. A batch deletion's outcome is
  the same either way (a held run is refused by the registry as by the
  gate). Item 1 of the 2026-12-04 note.
- A decision and a preview read the listing alone (`gateOf`,
  `SessionRequests.ts:451`): a host answering a long run's approvals one by
  one replayed that run's whole transcript once per answer. A gated request
  still reads the run's rows, so a damaged one strands the run. The gate's
  check, which had one caller, is inline.
- `texra history show` and `texra resume` read the listing alone
  (`packages/cli/src/runtime/history.ts:184`,
  `packages/cli/src/commands/resumeRun.ts:126`): every fact they read is a
  listing fact and none is the status notice, and over the background
  service the RPC no longer carries the run's transcript.
- `SessionViewAccessShape.read` says what naming a run adds, and the
  executions summary's comment no longer claims a transcript the summary
  does not read.

Open:

1. **The chat's resume check replays the run it names.**
   `packages/cli/src/chat/chatSessionController.ts:484` reads
   `view.read([id])` for `oneShotResumeNotice`, which reads only
   `takesFollowUps` and `outcome`, both listing facts: `read([])` gives the
   same notice. Left as the terminal chat's file.
2. **`Session.view.read`'s run argument has no production reader of the
   transcript it adds.** Its callers read listing facts, or a status notice
   (`packages/harness/src/tools/executions/processOutput.ts:130`,
   `packages/harness/src/tools/ExecutionsTool.ts:446`); the gate reads
   `actions`. What the argument still decides is whether a damaged history
   row is met (`rowReader.ts:294`), a side effect of the read. A cold read
   that is the listing, with the damaged runs found by a scan (as an
   earlier build's rows are, `rowReader.ts:184`), would retire the argument
   and the `session.view` RPC's `runIds`
   (`packages/texra/src/controllers/server/service.ts:289`), but scanning
   for rows that do not decode means decoding every row, so it needs a
   design first.
3. **The run listing reads the listing twice.** `listRuns`
   (`packages/harness/src/agent/storage/runListing.ts:28`, `:29`) replays
   the listing into a view and reads it again (`SessionLog.listing`, its
   one caller) for each run's `run.config`, which the view does not hold;
   and `texra history list` (`packages/cli/src/runtime/history.ts:153`)
   replays it a third time beside `listRuns` for a status key. The per-run
   `facts` read could give the config, but a run whose facts fail to read
   keeps its listing row only through the listing's config
   (`packages/harness/test/agent/storage/RunListing.vitest.ts`).

Checked and left:

- **The process output and the executions summary**
  (`processOutput.ts:130`, `ExecutionsTool.ts:446`) read the run's rows to
  show a status line; the status notice says when a history row is
  damaged, which a listing read may not have met. The output's display
  read comes after the status on purpose, so the order cannot flip.
- **A reused agent call reads the listing twice** (`reuseScope`, then
  `spentBy`, `packages/harness/src/agent/runtime/delegation/agentChild.ts:338`,
  `:361`): the second read is what the run has spent when the result is
  handed back, after the scope's rows were read; carrying the first would
  report an earlier spend under concurrent siblings.
- **Two cold-read implementations.** `SessionViewAccessShape.read` takes
  the head of a full `SessionInputs.read` stream
  (`sessionViewService.ts:249`, with a defect for a stream that yields no
  replay, `:264`), where `readSessionView` calls `readReplay` directly
  (`readSessionView.ts:89`). Sharing `readReplay` would need the cold read
  built in the controllers layer, beside the store, and `SessionInputs` is
  public; the gain is two PubSub subscriptions per read.
- **The view's run lookups against the current view.** `nounOf`
  (`SessionRequests.ts:87`) and `deleteAcceptedRun` name a run from the
  current view while the gate reads the log: a refusal's noun for a run
  the current view has not applied yet is the generic one. Reading it from
  the request's read would change wording for a closed run, which the cold
  read no longer holds.
