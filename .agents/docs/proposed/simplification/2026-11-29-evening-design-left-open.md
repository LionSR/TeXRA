# The largest design problems: what the 2026-11-29 evening sweep left open

Date: 2026-11-29
Status: proposed
Origin: the scheduled evening sweep on `main` at `2a955881f7`. Each part
lands what it can and records here what needs a design decision or more
room than one run.

## Today's merges

The part over the day's large merges (#15302, #15311, #15312, #15313)
checked what each added against the owners that already existed. It landed
five changes: a task in another project starts through the service's own
task start, the services of a TeXRA process are one named union, the spend
cap is one schema and the task tool's model field the child field, the
provider steps name the manifest's fields, and an unserved project task is
refused with the harness port's default. What it found and did not land:

1. **An enabled-model write reloads the host snapshot twice.**
   `openHostSnapshotSource` (`packages/texra/src/controllers/session/hostSnapshotSource.ts`)
   follows the store's change feed for the model selection and reasoning
   levels (`modelPickerChanges`, added by #15312) and still follows the
   `modelAccessChanged` app signal, which `setModelEnabled`'s caller in
   `settingsViewBody.ts` and `setReasoningLevel` (`packages/harness/src/model/reasoningLevel.ts`)
   emit after the same writes. The feed reports writes of this process too
   (`AppStateStore.changes`), so each such write runs `loadModels` from
   both followers. The signal cannot simply go: a store with no change feed
   emits only on subscription, the terminal chat follows the signal
   (`packages/cli/src/chat/tui/modelConnection.ts`), and the signal also
   announces writes the feed does not watch (a model-access preference, a
   sign-in). The decision is which channel owns "the enabled models
   changed": the feed for the keys it watches, with the signal kept for the
   rest, or the signal alone with the feed only for other processes.

2. **"This run already has a title" is read twice.** `runAgent`
   (`packages/harness/src/agent/runtime/executeAgent.ts`) scans a fresh
   registration's rows for a `run.description` (the title a `task` call
   gives, #15311) to skip the generated label, and
   `generateSessionDescription` (`sessionDescription.ts`) reads the run's
   facts for a title, but only on a resume (`resumed`). One check, the facts
   read for every run, deletes the row scan and the `resumed` parameter; it
   adds one store read to every fresh labelled root, which is why it did
   not land without a decision.

3. **`texra config edit` restates the headless-flag refusal.**
   `onHeadlessFlags` (`packages/cli/src/commands/_helpers/cliCommand.ts`,
   #15313) takes `'reject'` or a scripting form; `config edit` passes a
   function that throws its own `CliUsageError`, because the `'reject'`
   message names only the leaf command (`texra edit`). Giving
   `selectCliCommand` the command's full path would let `config edit` pass
   `'reject'` and delete the throwing function.
