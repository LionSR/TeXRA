# Data shapes the 2026-12-04 audit verified and did not land

Date: 2026-12-04
Status: proposed
Origin: the 2026-12-04 scheduled data-structure audit, read on `main` at
`33b4198`. Its PR lists what landed, the first of them an open item of an
earlier note: the request payloads' `requestId` and `runId`
(`2026-11-25-data-shapes-left-open.md` item 1). Two read-only scans covered
the harness and llm, the packages the 2026-12-03 scans left out; they
returned ten candidates, of which six landed and four are below. Each was
checked against its producers and readers and held back for the reason
given.

## 1. `Run.redirectedFrom` has no reader outside one suite

`packages/harness/src/effect/sessions.ts`: set by `runView`
(`packages/harness/src/effect/runHandle.ts`) through the recursion in
`resume` (`packages/harness/src/effect/sessionPrograms.ts`) and by the
service's session (`packages/texra/src/controllers/server/serviceSession.ts`);
read only by `packages/harness/test/effect/sessionPrograms.vitest.ts`. No
host, example or app module reads it.

Held back: `Run` is the SDK's handle, and the field is the only way an
embedder learns that a resume of an owned child went to its parent.
Deleting it (about 15 lines in five files) is a decision about what the
SDK promises, not a cleanup.

Landed 2026-12-07: the field is gone. A resume of an owned child answers its
parent's handle, so a caller that needs to know compares the handle's
`runId` with the id it asked for.

## 2. `readResult` is `readRunEnd` with a process run's exit

`packages/harness/src/agent/storage/runOwnership.ts`: `readResult` returns
the run's end and, for a process run, `exit`. Its readers are the CLI's
`history show` (`packages/cli/src/runtime/history.ts`) and the executions
tool's result read (`packages/harness/src/tools/ExecutionsTool.ts`), both of
which print it as JSON. This audit made `RunResult.outcome` required, which
it always was.

Proposed: an optional `exit` on what `readRunEnd` answers, with
`readResult`, `RunResultSchema` and the service protocol's `readResult`
(`packages/texra/src/controllers/server/protocol.ts`) gone. About 30 lines
in six files.

Held back: `RunEndSchema` is also the base of the stored `run.end` row
(`RunEndRowSchema`), so the read type and the row type would part, and the
window and the background service must change together.

## 3. The llm `ObservationPolicy` is a one-field bag

`packages/llm/src/turn.ts`: `{ deadlineAtMs }`, the third argument of
`Model.background.observe`, with one production producer
(`packages/harness/src/agent/runtime/run/backgroundTurn.ts`) and one reader
that decodes it to check one number (`packages/llm/src/api/background.ts`).

Held back: `Model` is the llm package's public interface. About eight
lines; take it when a second observation setting is ruled out.

Landed 2026-12-07: `observe` takes `deadlineAtMs` and checks it as a count.

## 4. `LocalRuntimeState` nests one field in the `local` view input

`packages/harness/src/shared/schemas/sessionViewInput.ts`:
`{ _tag: 'local', local: { runsHere } }`, with about twenty producers
(fixtures and design-harness scenes included) and two readers in
`packages/harness/src/shared/session/sessionViewUpdate.ts`.

Not taken alone: flattening it removes a type and no branch, across about
twelve files. Take it with the next change to the view inputs.

## 5. Checked and refused

- `ErrorContextSchema.model` (`2026-11-30-data-shapes-left-open.md` item 3)
  still needs the `log` row's version: the error payload is the one log
  payload decoded with `onExcessProperty: 'error'`.
- The follow-up disposition's `turn` number and drop `reason`
  (`2026-11-30-data-structures-left-open.md` item 4): still the store's
  only record of why a follow-up left unread.
- `injectTools` and `injectInstalled` as one union, `DelegationProposalDecision`
  as a union and `RunControls` flattened
  (`packages/harness/src/agent/runtime/`): each comes out at the same line
  count.
- `RunRegistry.answers`
  (`packages/harness/src/agent/runtime/runRegistry.ts`) is a map of maps,
  but the loop takes every answer of one run at once, so the nesting is
  the read.

## Still open from earlier notes

`2026-12-03-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 2 to 5;
`2026-11-28-data-shapes-left-open.md` item 6 with `WorkbenchTab` as a union
on `kind` (`2026-11-20-data-shapes-left-open.md`);
`2026-11-25-data-shapes-left-open.md` item 3; `ExecResult.success`;
`ToolFileAttachment`'s three payload fields
(`2026-11-18-data-shapes-left-open.md`).
