# Live views

Show what every agent is doing, live, in a browser, an editor or a terminal. Your UI reads one snapshot and never talks to a model.

[`@texra-ai/worldline/schemas`](./harness/schemas) and [`@texra-ai/worldline/transcript`](./harness/transcript) are browser-safe subpaths (zero Node.js built-ins or vendor SDK imports) that project committed session rows and live stream chunks into read-only [`SessionView`](./harness/schemas#sessionview) snapshots and [`TranscriptRow`](./harness/transcript#transcriptrow) items for the CLI TUI, VS Code webviews, desktop renderer, and static trace viewer.

## Observing `SessionView` and formatting `TranscriptRow`s

Every [`Session`](./harness/#session) publishes a live view. A single call to `session.view.current()` returns the [listing](./harness/schemas#sessionlisting) and all subscribed transcripts at the same instant.

- For the task list, read `session.view.listings`. A new fragment of text leaves the listing unchanged unless it also changes a summary.
- To wait on particular runs, use `session.view.listingsFor([runId])`. It supplies the complete listing on entry, even if the run has yet to start. Changes to other runs reach this reader only if they affect the selected summaries, holders or requests.
- For live status, follow `session.view.activity`. It reports the listing and its commit together when local holders, held runs, their spending or their requests change. A holder can appear before its run starts.
- To follow approvals, read `session.view.requests`. It supplies the initial list of answerable requests and a new list whenever that set changes.
- To show notifications, follow `session.view.attention`. The first update carries the current listing and announces nothing. Later updates name newly answerable requests in `arrived` and runs that just finished a turn in `finished`, omitting cancellations. Each update includes the listing from the same observation.
- To find an existing or future run at a wait or end, read `session.view.turnEnds`. A later change of approval at the same wait can update that run.
- For a conversation, call `session.view.subscribe([runId])` in a scope and read `session.view.changes`. Use [`transcriptOf(view, runId)`](./harness/schemas#transcriptof) on each snapshot. An absent transcript and a subscribed transcript with no rows are distinct.
- For a single snapshot, the session that owns the store also provides `session.view.read([runId])`. The read leaves the current selection unchanged.

The listing and transcript streams start with the latest complete snapshot available to the reader. A slow reader can skip intermediate snapshots. A cursor advance alone leaves both streams quiet.

To follow committed display events in order, use the local session's `view.eventBatches(from)`. Each batch gives the `rows` in order and the last commit read in `through`. Deletion removes the stored events of a run. A read can advance past them even when `rows` is empty. A reader active at the time of deletion receives the deletion itself, even if cleanup finishes before the reader catches up. To wait for the corresponding snapshot, use `view.applied(through)`. To replay a single activation, read [`run.events`](./harness/#run). The boundaries between streaming chunks can differ on replay.

Reading `run.view` selects the run's own transcript through its outcome. Child summaries remain in `view.listing`. To read a child's conversation as well, keep a subscription to its id in the same scope. The handle follows one activation. Once a later activation has taken its place, a new reader of the old handle's `view` receives no snapshots.

A selection takes effect when the reader receives its next complete batch. The example below waits for both the run's result and a snapshot containing the selection. See [`06-views-and-transcript.ts`](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/06-views-and-transcript.ts) for a runnable example.

```ts
import { Effect, Option, Stream } from 'effect';
import {
  acceptsFollowUp,
  generateRunId,
  runViewOf,
  sessionActivity,
  transcriptOf,
} from '@texra-ai/worldline/schemas';
import {
  elideText,
  rowHeadline,
  type TranscriptRow,
} from '@texra-ai/worldline/transcript';

function formatRow(row: TranscriptRow): string {
  const headline = rowHeadline(row);
  switch (row.kind) {
    case 'user':
    case 'assistant':
    case 'thinking': {
      const elided = elideText(row.text, { headLines: 2, tailLines: 1 });
      return `[${row.kind}] ${elided.head.join(' ')} (hidden=${elided.hiddenLines})`;
    }
    case 'tool': {
      const sections = row.model.sections.map((s) => s.kind).join(',');
      return `[tool:${row.log.toolName}] status=${row.log.status} headline="${headline}" sections=[${sections}]`;
    }
    case 'error':
      return `[error] ${row.summary.full}`;
    default:
      return `[${row.kind}] ${headline}`;
  }
}

const inspectRun = Effect.gen(function* () {
  const runId = generateRunId();
  yield* session.view.subscribe([runId]);
  const run = yield* session.start({
    runId,
    label: 'reader',
    system,
    tools,
    instruction,
    model,
  });
  yield* run.result;

  const view = yield* session.view.changes.pipe(
    Stream.filter((snapshot) => snapshot.subscriptions.has(run.runId)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
  const { listing } = view;
  const runView = runViewOf(listing, run.runId);
  const transcript = transcriptOf(view, run.runId);
  if (!runView || !transcript) return;
  console.log(
    sessionActivity(listing),
    listing.requests.length,
    acceptsFollowUp(runView),
  );
  for (const row of transcript.rows) {
    console.log(formatRow(row));
  }
});
```

## Two reducers over one history

Committed rows feed two separate reducers:

| Reducer                  | Output                                         | Authority                                                                                                                                  | Failure policy                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run state reducer**    | Internal `RunState`                            | **Execution and recovery.** Drives the agent loop's messages, offered tools, and in-flight call state.                                     | **Strict**: a malformed or incompatible row rejects the write batch or refuses resume on the run.                                                                                            |
| **Session view reducer** | [`SessionView`](./harness/schemas#sessionview) | **Display projection.** Updates the listing (run summaries, requests and activity counts) and the subscribed transcripts in one operation. | **Tolerant**: a row this build cannot read is skipped before the view sees it, so every run reads from its readable rows; a run whose end lost its result carries a `statusNotice` (`lost`). |

A run continues from `RunState`. Queries such as the executions listing use the shared `SessionView` once it has applied the commits through the start of the query. Every emitted `SessionView` is deeply read-only (`ReadonlyDeep`) and shares unchanged subtrees structurally across emissions.

Run state is one field on `RunView`, `standing`, which the reducer computes from the run's rows and this process's holders. It has one case per state: `created` (held here before its first activation), `running` (held here inside a turn, with `since` the turn's start, or `null` while it waits on a person), `waiting` (between turns, with `held` while a launch in this process still owns it), `interrupted` (not ended, not between turns, and owned by no launch here; a resume continues it) and `ended` (with the `outcome` from `run.end`, until an activation starts it over). `isHeld`, `isWorking`, `isInterrupted`, `outcomeOf` and `turnStartedAt` read it. Hosts derive display labels, styling, and list grouping from this field.

Each method of `session.records` accepts a run id or the specific task from a listing. With an id, the method reads the current run. When a selection may outlive its task, pass `{ runId, historyId, createdAt }` from the same observation. The session that holds the database rejects a read if the project store changed or another run now holds the id, even when the window has yet to receive that change.

For the complete agent configuration, including its system text and tools, use `session.records.readSetup(runId)`. A view carries only the launch details needed to display the run.

The view carries a run's outcome. For a completed child, `resultPreview` can also hold the first 180 characters of its reply, with whitespace collapsed. Resuming the child clears the preview. To read the complete response, files and structured value, use `session.records.readRunEnd(runId)`. It returns `null` while the current activation is open and after the run is deleted.

Use `session.records.readConversationPreview(runId)` for the latest assistant answer, or up to three recent messages if no answer exists. Each message keeps its one-based index in `readConversation`, and `messageCount` counts all nodes, including hidden provider reasoning. A preview includes up to 4,000 characters per message followed by an omission notice for longer messages. It returns `null` when no text is available. If only the complete answer text is needed, `readLatestReply` can skip the count and earlier messages.

For a page of display text, use `session.records.readMessages(runId, { offset: 0, limit: 20, characters: 2000 })`. The zero-based offset and the returned `total` both exclude provider reasoning. With these settings each of the first twenty messages has a text budget of 2,000 characters, with an omission notice and `truncated: true` for a longer message. The service sends only those excerpts.

A preview and a page of `/executions/{id}/conversation` read the source events for their selected messages. Both use the same positions as a full export. A tool result follows its call even when several calls finish out of order.

### Pure view queries (`@texra-ai/worldline/schemas`)

- **[`sessionActivity(listing)`](./harness/schemas#sessionactivity)**: returns `'approval' | 'running' | 'idle'` for window titles and status indicators.
- **`listing.requests`** lists the pending [`PendingRequest`](./harness/schemas#pendingrequest)s this client can answer. Each names a run in the current view.
- **[`acceptsFollowUp(runView)`](./harness/schemas#acceptsfollowup)**: returns whether a composer should allow `followUp.send` on `runView`: true for a run this process holds that is running or waiting, and for a stopped agent run (not a program) with saved steps, which a resume continues from its history; false for a run launched taking no follow-ups or one this build cannot read.
- [`runViewOf(listing, id)`](./harness/schemas#runviewof) looks up a run in the immutable Effect `HashMap` shared by successive views. Use `topRuns(listing)` and `childRuns(listing, run)` for display order.
- `run.parentId` identifies the immediate parent in this listing, and `run.rootId` identifies the top-level task. For a root, `parentId` is `null` and `rootId` equals `run.id`. [`ancestorRuns(listing, run)`](./harness/schemas#ancestorruns) visits parents nearest first. [`inRunTree(listing, run, id)`](./harness/schemas#inruntree) includes the named run itself.
- [`descendantRuns(listing, rootRunId)`](./harness/schemas#descendantruns) returns a map of the selected run and its descendants in breadth-first order. [`heldRuns(listing)`](./harness/schemas#heldruns) visits only the runs held here.
- Each run's `rollup` counts its descendants. [`rollupOf(children)`](./harness/schemas#rollupof) computes the same counts for a chosen group of children.

A [`RunView`](./harness/schemas#runview) identifies the original launch by `createdAt`, the commit of `run.start`. Its `launchedAt` is the wall-clock time. On resume, `createdAt` stays fixed and `activation` changes to the commit of the new `run.activate`. A run with no activation yet has `activation: null`. Use `parentId` and `rootId` for the current tree, or [`ancestorRuns(listing, run)`](./harness/schemas#ancestorruns) for the path to the root, nearest parent first.

## Listing runs

A command that needs only the stored runs can accept [`SessionHistory`](./harness/#sessionhistory), the part of a session that provides `listRuns`, `records` and `deleteRuns`. A connected command can read those records without subscribing to progress.

`session.listRuns()` returns the project's top-level agent runs, newest first. Use `session.listRuns({ limit: 10 })` for the ten newest entries or `session.listRuns({ prefix, limit: 10 })` for the ten newest whose ids begin with a literal, case-sensitive prefix. A limit of zero returns no entries.

For a resume menu, `session.listRuns({ limit: { continues: 50, blocked: 10 } })` skips finished programs and stops at the fiftieth run that can continue. It includes up to ten blocked runs encountered along the way, each with its reason. If fewer than fifty runs can continue, it searches the whole listing. The service applies both limits to one snapshot before sending the results.

Each [history entry](./harness/schemas#agentrunlistingentry) includes the title, launch time, model, input files, program, status fields and continuation decision from one snapshot. Use [`session.records.readSetup(runId)`](./harness/#runrecords) for a single run, including a child. It returns the full agent configuration, launch time, description, follow-up policy, standing and continuation flag. A missing run returns `null`. A process or background script has `config: null`.

## Cross-process synchronization

Use `session.view.subscribe(runIds)` to keep transcripts in the current view. The returned handle replaces its selection with `handle.set(runIds)`. Readers of a run share one transcript. Releasing a reader’s scope leaves the other selections intact. `view.subscriptions` contains the selected run ids. Writing rows and streaming text leave this set unchanged. The reader keeps its position in each transcript privately.

To forward inputs to another view, stream `session.view.watch({ aggregates, cursor, revision })`. Each [subscription](./harness/transcript#sessionsubscription) has a session commit cursor and a [starting sequence per transcript](./harness/transcript#transcriptsubscription). The sequence is inclusive. A reader that has applied sequence 12 asks for sequence 13. The host’s own set stays unchanged.

Start a new view with `cursor: 0` to receive the full listing. To change the selection or reconnect, pass the last cursor the view applied and the `revision` of the history it read. Take the revision from the latest `local` snapshot in a complete batch. `openSessionView` tracks it automatically. After a repair or a change of database, the same commit number can describe different rows. A missing or mismatched revision starts a fresh replay of the listing and the selected transcripts.

With a matching revision, the host sends the selected transcripts through that point and then the subsequent changes in commit order. When only transcript rows have changed, the host can read the selected transcripts through the latest commit directly. If changes have fallen out of memory and the listing might have changed, the reader also receives a fresh listing. This removes runs deleted while it was away, even if the database has already collected their rows.

For a fixed subscription, pipe the stream through [`sessionViews`](./harness/transcript#sessionviews) to get each complete read as `{ view, inputs }`. Before printing any input for an attached project task, match the view’s `historyId` and the run’s `createdAt` to the listed task. A later task can use the same run ID. For a renderer that changes its selection, pass the transport’s watch function to [`openSessionView`](./harness/transcript#opensessionview). Its scope owns one updater and all its subscriptions. The transport sends complete batches, so an interrupted replay cannot replace the last complete view.

A local `session.view.applied(commit)` waits for any committed position. For a reader returned by `openSessionView`, use `applied` only for positions its watch must receive. For instance, `session.runResult(runId, activation)` on the owning [`LocalSession`](./harness/#localsession) returns the end and its commit `at`. Send the owning session's `view.historyId` with the result. A remote reader can wait for `applied(at, historyId)` before displaying it. On reconnect, reject a result for a different history even if both stores reached the same commit. A repair changes the `revision` and keeps the `historyId`. A write to an unrelated transcript may never reach that reader.

Each read is an ordered batch of [view inputs](./harness/transcript#sessionviewinputschema).

- `local` names the history and its current revision and lists the runs the host process holds and the requests awaiting a decision. A service also names the conversation roots another client controls in `controlledElsewhere`. The view marks each such run and its descendants with `run.controlledElsewhere`, limits their actions to inspection and omits their requests from `listing.requests`.
- `event` carries a [display row](./harness/schemas#displayrow). A full replay starts with listing rows in commit order, then `subscriptions` and the selected transcripts in subscription and sequence order.
- `chunk` carries streaming text for active assistant, thinking and tool rows.
- `replay.complete` marks the end of a full listing and its selected transcripts. A reader catching up can receive later changes in the same batch.
- `drained` ends every watch batch, including the first. Its cursor records the commit the reader has reached. A write outside the listing and selected transcripts can advance the store without sending a batch. Control can change without a new commit, so two consecutive batches can carry the same cursor.

## `TranscriptRow` variants and `ToolRowModel`

A subscribed [`TranscriptView`](./harness/schemas#transcriptview) from `transcriptOf(view, runId)` holds `rows` (`readonly TranscriptRow[]`), `stages` (`readonly Stage[]`), and `finalRows` (the count of leading rows that an append-only terminal scrollback can print permanently).

When a run stops during a tool call, its card shows the interruption. The
built-in loop can still supply the result on resume, so the card and all
later rows remain live until the result arrives or the loop waits for input.
External agents start new calls on resume. A new activation closes the
previous text streams in either case. Follow `finalRows` when printing
permanent lines. A reader that exits at the end of one activation can
print the remaining visible rows as they stand.

| `TranscriptRow['kind']`      | Interface                                                                                               | Payload fields                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `'user'`                     | [`UserRow`](./harness/transcript#userrow)                                                               | `text` (`TranscriptText`), `sender`, `scriptDelivery`, `attachments`, `media`, `forkAt`                                                |
| `'assistant'` · `'thinking'` | [`StreamingTextRow`](./harness/transcript#streamingtextrow)                                             | `text` (`TranscriptText`), `streaming` (`boolean`), `cut` (`ResponseCut`)                                                              |
| `'tool'`                     | [`ToolRow`](./harness/transcript#toolrow)                                                               | `model` (`ToolRowModel`), `log` (`ToolCallLog`: the call's `toolName`, `status` and result), `section`, `attempt`, `cutByRunEnd`       |
| `'compactionActivity'`       | [`CompactionActivityRow`](./harness/transcript#compactionactivityrow)                                   | `block` (correlated compaction status: `running`, `completed`, `failed`, `cancelled`, `skipped`, `interrupted`; tokens freed), `label` |
| `'contextManagement'`        | [`ContextManagementRow`](./harness/transcript#contextmanagementrow)                                     | `label`, `items` (`StatItem[]`) for context edits and forks                                                                            |
| `'webSearch'`                | [`WebSearchRow`](./harness/transcript#websearchrow)                                                     | `query`                                                                                                                                |
| `'error'`                    | [`ErrorRow`](./harness/transcript#errorrow)                                                             | `summary` (`TranscriptText`), `details` (`readonly ErrorRowDetail[]`), `failure`                                                       |
| `'log'` · `'progressStatus'` | [`LogRow`](./harness/transcript#logrow) · [`ProgressStatusRow`](./harness/transcript#progressstatusrow) | Diagnostic log lines and transient progress rows                                                                                       |

### Updating a long conversation

For a full snapshot, read `view.rows`. A renderer that retains its layout can call [`transcriptTail(view)`](./harness/transcript#transcripttail) first. While `base` stays the same, any open tool call can receive more output and the last text row can grow. Positions, stages and the printable prefix stay fixed. Pass each visible row from `base.rows` to `current` to read its latest text, even after skipped frames. An unchanged row keeps its identity.

[`transcriptPrefix(before, after)`](./harness/transcript#transcriptprefix) gives the number of initial rows known to be unchanged. It can return zero after an earlier edit, or `undefined` when the stages differ. If all the earlier rows remain intact, an appended row can still join the last group. Reconsider that group and any decisions that depend on the run's position or the window width.

### Structured tool sections (`ToolRowModel`)

Each [`ToolRow`](./harness/transcript#toolrow) pre-computes a [`ToolRowModel`](./harness/transcript#toolrowmodel) whose `sections` (`readonly ToolSection[]`) let renderers paint tool cards without per-tool JSON parsing:

- **[`ToolStatusSection`](./harness/transcript#toolstatussection)** and **[`ToolBadgesSection`](./harness/transcript#toolbadgessection)**: status and metadata badges.
- **[`ToolIdentifierSection`](./harness/transcript#toolidentifiersection)**: one identifier (an agent, a model, a command).
- **[`ToolDiffSection`](./harness/transcript#tooldiffsection)**: unified diffs and line counts for file edits ([`formatHunkLines`](./harness/schemas#formathunklines)).
- **[`ToolCodeSection`](./harness/transcript#toolcodesection)** and **[`ToolTextSection`](./harness/transcript#tooltextsection)**: syntax-tagged code (`script` bodies, shell commands) and stdout/stderr text.
- **[`ToolFileSection`](./harness/transcript#toolfilesection)**, **[`ToolFileListSection`](./harness/transcript#toolfilelistsection)**, and **[`ToolFileGroupsSection`](./harness/transcript#toolfilegroupssection)**: workspace and run-storage file links.

### Static trace export (`TraceDocument`)

`session.records.readTrace(runId)` exports a run into a self-contained [`TraceDocument`](./harness/schemas#tracedocument), answered as `{ status: 'ok', trace, record }` when the run has one (validated by [`TraceDocumentSchema`](./harness/schemas#tracedocumentschema) and inspected with [`readTraceFacts`](./harness/schemas#readtracefacts) in `@texra-ai/worldline/schemas`) for offline viewing in `packages/trace-viewer`.
