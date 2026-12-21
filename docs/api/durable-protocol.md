# Saved runs, resume and approvals

Stop a run at any point and continue it later, even after a crash. Every model answer, tool result and approval is saved as it happens, so finished work is not repeated.

A run's state in [`@texra-ai/worldline`](./harness/) is the reduction of the append-only rows committed to its session database (`<namespace>.project-v1.db`: `harness.project-v1.db` by default, `texra.project-v1.db` in TeXRA). If a process exits or crashes mid-run, the next process that opens the storage root lists the run as interrupted, and `session.resume(runId)` continues it from its last write point.

## Approvals, commands, and resume in code

### Attaching an approval handler and resuming interrupted runs

For interactive review, set `approval: 'ask'` on the run and attach a [`SessionHost`](./harness/#sessionhost) with `session.attach({ approve })`. The default `yolo` policy can allow named tools to run commands or edit files without prompting. Without a host that can answer, requests requiring a person are denied and approval-gated `runTools` cause launch to fail.

Use [`session.resume(runId)`](./harness/#session) to continue an interrupted run. See the runnable examples for [approvals](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/04-approvals-and-requests.ts) and [resume](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/05-durable-resume-and-fork.ts).

Each request awaiting a person has an opaque `requestId`. A reconnect sees the same id while the request is pending. A call that asks again receives a new id, even if its text is identical. Send back the original `runId` and `requestId` with each decision. Once the request has closed, its preview is unavailable and a late decision is rejected.

```ts
import { Effect, HashMap } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import {
  isInterrupted,
  type PendingRequest,
} from '@texra-ai/worldline/schemas';

const resumeInterruptedRuns = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots, { persistent: true });

  yield* session.attach({
    approve: (request: PendingRequest) =>
      Effect.sync(() => {
        if (request.payload.kind === 'bash') {
          return { action: 'approve' as const };
        }
        return {
          action: 'reject' as const,
          feedback: 'Requires manual review.',
        };
      }),
  });

  const view = session.view.current();
  for (const runView of HashMap.values(view.listing.runs)) {
    if (isInterrupted(runView)) {
      const resumed = yield* session.resume(runView.id);
      const end = yield* resumed.result;
      console.log(`Resumed ${resumed.runId} -> ${end.outcome}`);
    }
  }
});
```

For a `planApproval` request, `approve` accepts the plan in the current conversation.
Only `approve_and_goal` starts a background goal. Before returning that decision,
check `request.payload.data.maxCostUsd`. It is the proposed budget in US dollars
for this goal, which can differ from the user default. Zero means no spending limit.
The built-in strategy checks spending between rounds, so the final round can take
the total over budget.

### Sending runtime commands (`session.request`)

The host sends a [runtime command](./harness/schemas#runtimecommandschema) through [`session.request`](./harness/#session). When a person selects a task from a project listing, keep its `runId`, `historyId` and `createdAt` together. A deleted task can leave its id available to a new task.

For `followUp.send`, `run.stop` and `run.delete`, pass `target: { historyId, createdAt }` alongside `runId`. The session checks that it still holds the selected task. For example, if the task disappears while an attachment is being read, the message cannot reach its replacement. A caller that has just allocated an id can still stop the launch by that id before its first record exists.

```ts
import type { ProjectRun, Session } from '@texra-ai/worldline';

function sendMessage(session: Session, run: ProjectRun, text: string) {
  const { runId, historyId, createdAt } = run;
  return session.request({
    kind: 'followUp.send',
    runId,
    target: { historyId, createdAt },
    text,
  });
}

function stopTask(session: Session, run: ProjectRun) {
  const { runId, historyId, createdAt } = run;
  return session.request({
    kind: 'run.stop',
    runId,
    target: { historyId, createdAt },
    reason: 'user',
  });
}
```

An approval belongs to a particular pending request. A fork starts a new task at a completed step. Omit `at` to use the latest such step.

```ts
const approve = session.request({
  kind: 'request.decide',
  runId: pendingRequest.runId,
  requestId: pendingRequest.requestId,
  decision: { action: 'approve' },
});

const fork = session.request({ kind: 'run.fork', runId: run.runId });
```

## Storage model and single-process locking

When opened with `{ persistent: true }`, a [`Session`](./harness/#session) opens `<namespace>.project-v1.db` under `roots.storage`; without `persistent: true`, it runs the same SQLite schema in memory.

Every durable event is a row in the `event` table with two sequence numbers:

- **`commit`**: monotonic integer ordering rows across the store.
- **`seq`**: dense `1..N` integer ordering rows within one aggregate: a run, keyed by its run id. A plugin's durable state is a `plugin.fact` row on a run.

Repeated model-facing values (a system text, an offered tool's declaration, the agent a request ran as, and a request's recorded context) are stored once per run by SHA-256 digest as `context.blob` rows, and any payload string of 4096 characters or more once per store as a compressed blob.

To identify the request behind an answer, use the context digest in `response.sent.request` and the origin in `turn.requestedOrigin`. For an observed background job, use `request` and `origin` on the `accepted` row with the same invocation id and attempt. The row with the digest also records `unchained: true` when the provider lost the continuation and the retry sent the full history. A run can reuse an earlier context. If neither row names it, the selection is unknown.

Each project store is locked exclusively by the process that opened it for the lifetime of its SQLite connection:

- Opening a locked store from a second process fails immediately ("Another process already has this project open; close it there first.") rather than waiting.
- Writing to a closed aggregate (such as a deleted run) fails with `DatabaseAggregateClosed` without writing any rows, and the run stops.
- When a process terminates unexpectedly, its SQLite lock is released. The next session that opens the store marks unfinished runs with no active owner as interrupted in [`SessionView`](./harness/schemas#sessionview), allowing `session.resume(runId)` to continue them.
- `sessions.close(roots)` interrupts the session's runs and waits up to `SESSION_CLOSE_DEADLINE_MS` for them, writing nothing for them: each is left as its rows stand and reads as interrupted, resumable, at the next open, as after a crash. Runs still live past the deadline are reported in `abandoned`.

## Write points (`W1`–`W6`)

The run loop commits a row before each step that depends on it. These are the
six write points of the [spec](https://github.com/LionSR/TeXRA/blob/main/packages/harness/docs/spec.md)
(section 4), along with the recovery behavior if the process stops immediately
after each one (section 9):

| Write point                | Committed row(s)                                                                                                                    | Recovery behavior on resume                                                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **W1 — Request context**   | `context.blob` rows before the request leaves the process; `model.message` (`accepted`) before accepted background work is observed | The turn has no recorded outcome, so it is sent again. An operation the provider accepted is observed rather than resubmitted.                                                                                                                                             |
| **W2 — Model response**    | `model.message` (`response`)                                                                                                        | Reuses the committed response; the model is not called again for it.                                                                                                                                                                                                       |
| **W3 — Tool intent**       | `tool.intent`, after pre-call hooks and the guard, before the body                                                                  | An in-flight call is not run again, even one that was waiting on a request: it settles with an unknown outcome, as in Codex and opencode, and the model decides. A call of the response with no intent (one that was waiting for its approval) is reported as not started. |
| **W4 — Tool result**       | `tool.result`, before the delivery that continues the loop                                                                          | Reuses the result; the tool is not run again.                                                                                                                                                                                                                              |
| **W5 — Position**          | `run.position` at every wait and every halt                                                                                         | Continues from the recorded position. At a halt (`run.end`), a program's run remains finished (`resume` returns `finished`), whereas any other loop-driven run continues in a new activation.                                                                              |
| **W6 — Operation retired** | `model.message` (`retired`), when an accepted operation will not be observed again                                                  | The turn is sent anew instead of observing work that is gone.                                                                                                                                                                                                              |

### Approval requests

- A pending request lives in the process that runs the call asking it, for as long as the call waits, as in Codex and opencode: it is listed in the session view (which every window attached to the background service receives) and nothing of it is written. Its outcome reaches the model as the call's result; a grant ("approve all in this task") stays durable as the run's `approval.policy` row.
- A run that stops, or a process that exits, takes its waiting requests with it. After a restart the call that was waiting asks again only if it runs again: a call waiting for its approval before its body started is reported to the model as not started, and one waiting inside its body (an edit's review, a question, a plan) settles with an unknown outcome.
- An answer to a request that does not wait in the running process (answered already, or of a run that is not running) is rejected with the reason.

### Model retries

- A turn's attempts, their failures and the retries after them are kept in memory and never written, as in Codex and opencode.
- Automatic resends wait out the provider's `retryAfterMs`, else an exponential backoff that each call counts for itself, within the binding's budget; when it is spent, the turn ends failed and the failure is shown.
- A resume sends the turn anew with a fresh budget; a request in flight when the process died is sent again, uncounted.

### Child runs and `context.edit`

- **Children**: a child's `runId` is minted like any run's, and `run.start.parent.call` names the call that launched it. A parent's call that a crash cut short settles as outcome unknown, as Codex (aborted) and opencode (errored) settle it: the parent never reattaches to the child or resumes it. When the parent resumes, each run below it (a child, or a child's child) that the dead process left with no end is ended failed with a notice that its outcome is unknown. Calling `session.resume(childRunId)` resumes the child itself.
- **Context edits (`context.edit`) and forks (`run.fork`)**: compaction and forking both write `context.edit` rows that replace a message slice `[from, to)` against a recorded `base` edit. `run.fork` creates a new run whose `run.start.provenance` is `{ from, at }` (the source run's `id` and `uid`, and the cut's `seq`), seeded with a `context.edit` snapshot at `at`.

## Crash-conformance invariants (`I1`–`I9`)

For a store cut at any commit `1..N`, reopened and resumed, the design holds nine invariants (no suite checks them today):

| ID     | Invariant                                                                                                                                                                                                                                                                     |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **I1** | **Outcome equivalence**: recovery from any commit point reaches the clean run's outcome, preserving committed answers, tool results, children, and context edits.                                                                                                             |
| **I2** | **Single tool result**: a tool call with a committed `tool.result` is never executed a second time.                                                                                                                                                                           |
| **I3** | **At most one response per model invocation**: recovery never appends a second `response` row to an invocation that already committed one.                                                                                                                                    |
| **I4** | **Approval and uncertain side effects**: an approval-gated call never runs before it is approved in the process that runs it, and an interrupted call never re-runs unprompted.                                                                                               |
| **I5** | **Children end**: a child the crash left unfinished ends with an unknown outcome when its parent resumes; nothing launches it again for its call; every child receives a terminal row.                                                                                        |
| **I6** | **At-most-once child delivery**: a child's result reaches each run it works for at most once; a result a recipient cannot take remains recorded in the child's run report.                                                                                                    |
| **I7** | **Context edit and fork preservation**: committed compactions and forks recover with the exact message history they committed.                                                                                                                                                |
| **I8** | **Atomic stop**: a stopped run's halt and `run.end` commit together, so recovery never mistakes an acknowledged stop for an interrupted run. If a process exits without an explicit stop, neither row is written and its runs appear as interrupted, matching crash recovery. |
| **I9** | **Durable policy revocation**: revoking an approval bypass is acknowledged only after the `approval.policy` row commits to SQLite.                                                                                                                                            |

## Storage failure outcomes (`S1`–`S6`)

| ID     | Failure class                                           | Behavior                                                                                                                                                                                                                                                                                               |
| ------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **S1** | [`DatabaseOpenFailed`](./harness/#databaseopenfailed)   | Session open fails with the underlying cause (stores written by incompatible earlier or newer builds fail without modification); corrupted databases are moved to `<file>.corrupt-<ms>` ([`SessionStoreMovedAside`](./harness/schemas#sessionstoremovedaside)).                                        |
| **S2** | (none: a skip)                                          | A row this build cannot read (a kind it lacks, another version, a payload or blob that does not decode) is skipped with one warning per kind and reason; its run lists, reads and resumes from the rest. A run whose `run.start` cannot be read still lists, but has no record, so nothing resumes it. |
| **S3** | [`DatabaseReadFailed`](./harness/#databasereadfailed)   | A read that fails (the disk, the store) rejects; a row it could read but not decode is never one (S2).                                                                                                                                                                                                 |
| **S4** | [`DatabaseWriteFailed`](./harness/#databasewritefailed) | Transaction rolls back completely and the active run terminates with a typed failure.                                                                                                                                                                                                                  |
| **S5** | `DatabaseAggregateClosed`                               | No rows are written, and a run whose aggregate has been closed stops without retrying. A project store locked by another process cannot be opened.                                                                                                                                                     |
| **S6** | `RunChanged`                                            | A deletion targeting a run lifetime that has already restarted writes nothing and reports that the run changed. A row that violates store invariants (such as a duplicate `run.start`) fails the writing fiber as a defect.                                                                            |
