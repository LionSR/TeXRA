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
