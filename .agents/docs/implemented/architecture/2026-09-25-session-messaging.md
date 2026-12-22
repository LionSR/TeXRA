# Session messaging: one inbox row for every run-to-run message

Status: implemented

The owner asked that live runs in one project be able to message each other the
way terminal sessions do under tmux, and that subagent → orchestrator reporting
use the same pattern. This note records the design as built and the owner's
decisions of 2026-09-26. Paths are under `packages/harness/src/`.

## Summary

- **A message is a `followup.queued` row on the recipient run's own aggregate.**
  The same row carries user input, child reports, orchestrator follow-ups, peer
  messages and a run's notes to itself. Its sender is `from`
  (`shared/schemas/followUp.ts`).
- **Sending is one verb, `executions send`** (`tools/executions/send.ts`).
  Listing is the `/executions` view, and waiting is `executions wait`.
- **A sender names only itself.** Where it stands relative to the recipient
  changes nothing about how its message is read, so the row stores no relation.
  The listing works it out from the run tree when it prints (`relationTo`,
  `tools/executions/executionListing.ts`).
- **No guards.** There is no hop limit and no mailbox cap. A loop between agents
  is stopped by a person stopping the runs.
- **Runs talk as a graph over a tree.** Any run may message any run in the
  project. The tree (`run.start.parent`) says only who supervises whom: who
  launched whom, who stops whom, whose concurrency budget a run draws on, and
  where a run's automatic report goes.
- **Same process only.** A message to a run another process holds fails loudly
  and writes nothing: one process holds a project's store at a time.

What a user calls "sessions alive in one project" are **runs** inside one
session: one `SessionHandle` per storage root, backed by one `texra.db`.
Messaging adds no session concept, transport, table, aggregate kind, subscribe
surface or writer.

## The row

```ts
// shared/schemas/followUp.ts (abridged)
export const FollowUpSenderSchema = Schema.Union([
  // `source`: the service that delivered the message, absent for local input
  Schema.Struct({
    kind: Schema.Literal('user'),
    source: Schema.optional(MessageSourceSchema),
  }),
  // `uid`: which run had the id when it sent, so a link never opens another
  Schema.Struct({
    kind: Schema.Literal('run'),
    runId: RunIdSchema,
    uid: Schema.optional(Schema.String.check(Schema.isUUID())),
  }),
  // the run's own note, read no earlier than `due`
  Schema.Struct({ kind: Schema.Literal('self'), due: Schema.Int }),
]);
```

There is no default sender, so the compiler finds every producer. The row's
content is either a message (its text, what surfaces show instead, media and
activated skills) or a child's report, whose facts it keeps typed.
`followUpKind` says which of the four kinds a row is: a user's, a message, a
report or a note.

## Names

An agent's name is the `agent` of its `run.start.identity`, read everywhere as
`RunView.label`. `nameChild` (`agent/runtime/agentNames.ts`) chooses it at
launch: the call's `label`, else the plugin agent's or program's name, else a
star's name (Vega, Rigel, …) for an agent that has neither. A name taken in the
same conversation gets a number ("reviewer 2"), so a name there means one agent.
The config's `label` stays the agent's type, which hooks match on. A run is
still addressed by its id; the listing prints the two side by side.

## Display

A renderer names the sender from the run the row's `from` points at, never from
the message's text.

- **Waiting.** A queue entry (`QueuedMessage`) carries the same `sender` as the
  transcript row it becomes, so it is drawn as that row, with when it is read if
  that is not the next step (`queuedMessageFacts`). A person edits or cancels
  what they typed (`followUp.remove`): Edit returns the text and media to the
  composer once the message has left the queue. The recipient's row in Activity
  counts its queue.
- **Read.** The recipient's transcript shows `<from> → <to>` with the first line
  and a link to the sender.
- **Sent.** The sender's transcript shows the same line with a link to the
  recipient. One a script sent stands under that script, in view while the
  script's other calls are collapsed.
- **To an agent.** `/executions` lists `parent=<id> (<name>)`. The history query
  has a `messages` table (sender, recipient, kind, text, `unread` / `read` /
  `dropped`, and both times), so an agent can ask who told whom what.

## Sending

`executions send` (`{ path: '/executions/<runId>', action: 'send', message }`)
frames the body once as
`<run-message from="<callerRunId>" agent="<name>">… </run-message>` and submits
it to the recipient's inbox (`agent/followUp/Inbox.ts`). It refuses:

- a message to itself;
- an unknown run, or one that ran once and takes no messages (a script, a
  command, a headless run);
- a run its user stopped, since only the user's own message continues it.

| Recipient            | What happens                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------ |
| Running mid-turn     | The row commits and is read before the next model request, or at the next turn boundary    |
| Waiting              | The row commits and the recipient takes a turn now                                         |
| Ended, or not loaded | The row commits and the session resumes the run to read it                                 |
| Detached child       | Top level in the view and unrelated to its former orchestrator, which may still message it |

The row is committed before any result is acknowledged; pending rows are seeded
into the run's input on resume; `followup.consumed` commits in the same batch as
the message it becomes. A crash therefore re-delivers the row and never delivers
it twice.

The human surfaces send through the `followUp.send` request: the composer on a
run, and `texra tasks send <id> <text>` in the CLI.

## Waiting

`executions wait` watches committed state, not a callback: the wait ends when
the caller's entry in the session view's `queuedFollowUps` gains a `followUpId`
it did not hold when the wait started (`tools/ExecutionsTool.ts`). The caller is
inside its own tool call, so its pending rows stay unconsumed for the whole
wait; comparing id sets, not counts, survives the `SubscriptionRef` coalescing
several changes. Any row queued for the waiting run ends the wait, whoever sent
it: a child's report, a peer's reply or a human's message. A
compaction is a request, not a follow-up row, and does not end a wait.

## Subagent reporting on the same row

- **Child → parent report.** Every child is a run that ends. The transaction
  that commits its `run.end` queues its report on the input of each run it
  worked for (`agent/storage/runLifecycle.ts`), with a delivery id that makes a
  replay write nothing.
- **Parent → child.** `executions send`.
- **Peer ↔ peer.** `executions send`.
- **Human → any run.** The composer.

The `/executions` listing (`tools/executions/executionListing.ts`) marks each
run with what it is to the caller, an `unread=N` count, and when it wakes to
read its own note.

## Plugin boundary

The `followup.queued` row with `from` and the wait reading committed follow-ups
are core and not switchable: subagent
reports travel on this row, so a plugin switch must never cut a child off from
its orchestrator. `executions` is a harness built-in.

## Owner decisions (2026-09-26)

1. **Cross-process relay: deferred, not dropped.** Messaging is in-process. A
   sender-owned outbox that the recipient's owner re-admits would be additive (a
   re-admitted row lands in the same admission and the same view) and needs its
   own ruling against single ownership.
2. **No kill switch and no `agent-messaging` plugin** until a misbehaving
   society is observed.
3. **A child's report ends `executions wait`.** That is what the wait is for.
4. **Messages land at the turn boundary.** No mid-turn steering by another run.
5. **No multicast addresses** (`@children`, `@siblings`) until a workflow needs
   them.
6. **`/compact` does not end a wait.**
7. **Agents talk as a graph, not a tree.** Any run may message any run in the
   project.
8. **No hop limit and no mailbox cap.** Both were built and deleted as too
   complicated for what they buy; a loop between agents is stopped by a person.

## Considered and rejected

- A `PubSub` or `Mailbox` per run: a second subscribe surface that loses
  durability, since an in-memory message dies with its process.
- `@effect/cluster` entities or an actor runtime: sharding and routing machinery
  for one process, with addressing that duplicates the session view.
- A courier on every message, in-process child reports included: it puts an
  asynchronous hop on every subagent result's critical path and writes durable
  progress rows.
- A separate `send_message` tool for peers: two send verbs split by relation.
</content>
