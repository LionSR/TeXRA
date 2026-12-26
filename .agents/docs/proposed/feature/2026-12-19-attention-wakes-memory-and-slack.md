---
created: 2026-12-19
status: proposed
---

# PRD: what waits on you, what comes back, what it kept, and asking from Slack

Baseline: `main` at `94087fae1` (2026-12-19). Paths are relative to the repo
root. The owner's direction of 2026-12-19, after comparing TeXRA with Orca,
Hermes Agent and Claude Code:

- Make the agent pleasant to leave alone: show what needs the person, what
  the agent will come back to, what it remembered, and what it wrote for
  itself.
- Connect to Slack through TeXRA Cloud, the Supabase project this repo already
  deploys. Message content may pass through it and stay there until the
  person's computer takes it, at most 24 hours.
- Build nothing Supabase, Slack or this code already provides, and where a
  fact has several owners today, give it one before adding a reader.

Mock-ups over the real components are the `pa-home`, `pa-coordinator`,
`pa-memory` and `pa-files` scenes of
`packages/desktop/design-harness/scenes/personalAgent.ts` (run
`node shoot.mjs` there). Everything under a `pa-` class in them is proposed.

## Problem

- **What waits on the person is counted, not listed.** The desktop shows
  "2 waiting" over its project list and a dot on a collapsed project. To find
  the two things, the person opens each project. A turn that finished while
  they were away is announced once by an OS notification; after that nothing
  marks it as unread.
- **A wake is invisible.** A run can arrange its own next turn
  (`packages/harness/src/tools/WakeTool.ts`). Nothing on screen says one is
  pending, when it is due, or lets the person cancel it or run it now, and the
  background service lets go of a project whose only business is a pending
  wake (the [project's agent PRD](./2026-11-22-a-project-s-agent.md), R3, not
  built).
- **Memory is two folder buttons.** Settings › Memory
  (`packages/texra/src/ui/settings/tabs/MemoryTab.ts`) opens the two folders
  in the file manager. The person is not told when a note is written and
  cannot see, without leaving the app, what the agent believes about them.
- **A conversation has no place of its own to work.** Each run has a storage
  directory whose leftover files are listed as its generated files
  (`packages/harness/src/tools/executions/runGeneratedFiles.ts`), but no
  prompt text mentions it, so a throwaway script or an intermediate table is
  written into the project and asked about like an edit to the paper.
- **Away from the desk there is no way to ask or to answer.** An approval
  waits until the person is back at the machine.

## Who it is for

One researcher. Their own computer does all the work and holds every file,
note, key and conversation. TeXRA Cloud carries messages to and from Slack and
nothing else.

## Goals

1. One list, across projects, of what needs the person, with one click to
   each item.
2. A pending wake is visible wherever its conversation is, and can be
   cancelled or run now.
3. The person sees a note when it is written and can read, edit and delete
   every note inside the app.
4. A conversation's working files stay out of the project until the person
   says otherwise, and writing them asks nothing.
5. The person can ask a project's agent from a Slack thread and answer its
   approvals there.

## Non-goals

- A schedule editor or recurring schedules. An agent that wants to repeat
  arranges its next wake each time, as today.
- Running an agent in the cloud. A computer that is off answers when it is
  back.
- Syncing memory, conversations or settings between machines.
- A memory format. Notes stay ordinary Markdown files.
- Anyone but the owner asking through Slack.
- A phone app. Slack is the phone surface.
- Starting at login and a tray icon. Both wait on the owner question below.
- A TeXRA account. Nothing here needs one. If sign-in returns it is
  [its own PRD](./2026-12-19-a-texra-account-that-gates-nothing.md) and its
  own PR (owner, 2026-12-19), and the relay must not wait for it:
  Supabase lets an anonymous user link a sign-in method later and keep its
  rows.

## How it looks to the researcher

1. **Monday, the desktop window.** Above the project list, "Needs you" has
   three rows: a command to approve in the paper, a question from the Lean
   blueprint, a finished slides draft not yet read. Below it, "Coming back"
   lists two wakes with their times. Each row opens its conversation.
2. **In the conversation.** Under the agent's reply one quiet line says what
   it just remembered, with Edit and Undo. Above the composer one line says
   when it will be back and why, with Run now and Cancel.
3. **Settings › Memory** lists every note in the two folders: its text, the
   conversation it came from, edit and delete.
4. **The Review pane** lists the edits to the project, which the person
   reviews, and under them the conversation's working files, which need no
   approval. Save to project copies one into the project.
5. **On the train.** In the paper's Slack channel they mention TeXRA and ask
   what changed in section 3. The reply arrives in the thread with the PDF.
   The agent then asks to run a cleanup command; they press Approve in the
   thread.

## Refactor first

Each feature below adds a reader to something that already has too many, or
a second caller to something written for one. These come first, each in the
PR that adds the new reader.

### F1. One owner for what needs the person

Today the harness publishes, per session, what newly needs attention
(`attention` in `packages/harness/src/shared/session/sessionViews.ts`: the
requests that arrived and the turns that finished). Four places then decide
the cross-project answer for themselves:

| Reader                                                        | What it computes                                    |
| ------------------------------------------------------------- | --------------------------------------------------- |
| `packages/desktop/src/main/desktopAttention.ts`               | the dock badge count and the OS notification lines  |
| `packages/desktop/src/renderer/desktopShell.ts`               | "N waiting" and the dot on a collapsed project      |
| `packages/desktop/src/renderer/main.ts`                       | the dot on the button that reopens a hidden sidebar |
| `packages/extension/src/progressView/ProgressViewProvider.ts` | the view's badge                                    |

Each counts `listing.requests`. Only the first knows about a finished turn,
and it forgets it after the notification.

- Move the cross-project part of `followDesktopAttention` into the app
  (`packages/texra/src/controllers/`), host-neutral: one value holding the
  items (project, run, what it needs, since when) and their count, with the
  badge and the notification as ports the host serves.
- An item for a finished turn stays until the person has seen that run. Which
  runs the person has seen is the one new fact, kept by the app.
- The desktop renderer takes the list in its host snapshot and deletes its
  two sums. The extension reads the same count.
- Slack (R5) is one more port. Nothing about Slack reaches the list's owner.

### F2. One answer to "does this project still have business"

`runsAtWork` (`packages/texra/src/controllers/server/service.ts`) answers it
for the service, and `packages/texra/src/controllers/server/serve.ts` reads
it in two places. A wake not yet due is not counted. This is R3 of the
project's agent PRD; it is listed here because R2 below is useless without it.
One predicate, read by both sites.

### F3. One client for TeXRA Cloud

`packages/texra/src/telemetry/UsageLogService.ts` is the only caller of the
cloud on `main`. It holds the endpoint as its own constant and identifies
itself with the anonymous install id. The Slack relay is the second caller:
in that PR the endpoint and the identity move to one module both read. Not
before: an extraction with one caller is not allowed here.

### F4. Edge functions reuse what is there

`supabase/functions/_shared/` already has the HTTP, CORS and auth helpers, and
the functions are written with Hono. The three Slack functions use them and
add one thing, Slack's request signature check, beside the Standard Webhooks
check in `supabase/functions/before-user-created/webhookVerification.ts`. No
Slack SDK: verifying a signature and posting a message are two `fetch` calls.

### F5. Working files come from the walk that exists

`listRunGeneratedFiles` is already the one walk of a run's directory, shared
by the `executions` tool and the CLI's history view. The Review pane
(`packages/desktop/src/renderer/reviewPane.ts`) becomes its third reader. No
second listing.

## Requirements

### R1. Needs you

- The rail's first section lists F1's items, newest first, across every open
  project: a request (approval, question, proposal, plan) or a finished
  top-level turn not yet seen. The count moves from the Projects heading to
  this one; the section is absent when the list is empty.
- A row shows what is needed in the request's own words (the command, the
  question), then the project and conversation. Clicking opens it, as a
  notification click does today.
- One home per action: the row opens the conversation, where the existing
  request panel answers. No approve button in the rail.

### R2. Coming back

- A pending wake is already in the session view as a queued follow-up
  (`packages/texra/src/ui/progress/components/QueuedFollowUps.ts` shows queued
  messages). Show a wake as a wake: its due time and its note, above the
  composer, with Cancel and Run now. Nothing new is stored, but a person
  cannot act on a queued row today (only the run can, through `wake`): the
  two actions are one new session request on a queued note, drop it or make
  it due now.
- The rail's second section lists the open projects' pending wakes by due
  time. It is read-only: its rows open the conversation.
- A wake whose time passed while no process held the project runs once at
  the next open, as today, and the turn says it is late and by how much.
- A turn a wake started shows the note that started it as the message it
  answers (the project's agent PRD, R4).

### R3. Notes the person can see

- **When one is written.** A file-tool call that writes inside a memory
  folder (`packages/harness/src/agent/memory/memoryLayout.ts`) is already a
  card of the transcript. Show it as one line under the reply: which folder,
  the note's first line, Edit, and Undo, which restores the file's content
  from before the call. No new row: the line is that call's card, read by its
  path.
- **All of them.** Settings › Memory lists both folders' notes: text, where
  it came from, edit, delete, and how much of the index a request reads. Open
  folder stays, once per folder.
- **Where a note came from** is read from the run history, not written into
  the note: the conversation whose call last wrote the file. A note written
  by hand has no source and says so.
- **Tidy-up comes after.** Merging duplicates and archiving stale notes while
  idle is the Coordinator's work, reported as an ordinary message. It
  archives and never deletes. It is built only once the list above exists to
  review it in.

### R4. Working files

- A run is told once, in its environment text, where its own directory is and
  that scratch work belongs there. The same path is in the environment of the
  commands it runs.
- Writing strictly inside that directory asks nothing. Everything else asks
  as today. The rule is the path, not a setting.
- The Review pane lists them under the project's changes (F5). Save to
  project copies a file to a path the person picks, as an ordinary reviewed
  edit.
- They live and die with the conversation: deleting the run deletes its
  directory.

### R5. Slack, through TeXRA Cloud

The cloud is a mailbox. It never reads a project and never calls a model.

- **Install.** One TeXRA Slack app. Settings has Connect Slack, which opens
  the Slack install page; an edge function finishes the OAuth exchange and
  keeps the workspace's bot token in Vault. The person's computer never holds
  a Slack secret.
- **Identity.** No TeXRA account. Pressing Connect Slack signs the computer
  in to the relay as an anonymous user and links that user to the Slack user
  who completes the install. Rows are readable only by their user (row level
  security). A person who never connects Slack has no cloud identity at all.
- **In.** Slack posts an event to an edge function, which checks the
  signature, drops anything not from the linked Slack user, inserts one row
  and answers. Slack requires an answer within three seconds and retries up
  to three times, so the row's key is Slack's event id.
- **To the computer.** A trigger on the table broadcasts "you have mail" on
  the user's private channel (Realtime Broadcast, which Supabase recommends
  over table subscriptions; Realtime cannot apply row level security to a
  delete, and these rows are deleted on delivery). On that signal, and when
  it connects, the computer reads its rows, starts the work and deletes them.
- **Out.** The computer calls an edge function with the thread and the text
  or file; the function posts with the bot token.
- **What maps to what.** A channel is linked to a project by the person, on
  the computer. A thread is one conversation. A direct message to the app
  goes to the Coordinator. A mention in an unlinked channel is answered with
  how to link it.
- **Who may ask.** The owner only. Other people's messages in a thread are
  context the agent may read when the owner asks; they start nothing, and a
  button pressed by anyone else does nothing.
- **Approvals** are R1's items: a request that arrives while the conversation
  was started from Slack is posted in its thread with the same choices the
  request panel offers.
- **Offline.** A cron job in the database deletes rows older than 24 hours
  and, for a row older than a few minutes, posts once in its thread that the
  computer is not reachable.
- **Privacy.** The terms and the privacy page say what passes through and for
  how long before this ships. Nothing is logged from a row's content.

## What stays as it is

- **Stores.** The session database and the memory folders are the only
  record. The cloud table is a queue that empties.
- **Approvals.** Every request is still asked by the harness and answered
  once. Slack is another place the same answer is given from.
- **The Coordinator.** Its tools (`packages/texra/src/tools/CoordinateTool.ts`)
  are unchanged. R1 gives the person the list the Coordinator already reads
  with `coordinate`.

## Other notes

- **[A project's agent](./2026-11-22-a-project-s-agent.md).** Its R3 is F2
  here and its R4 is part of R2. Its line "not a cloud service" still holds
  for where agents run; R5 adds a relay, which that note did not consider.
- **[The orchestrator PRD](./2026-09-26-orchestrator-over-projects.md)** says
  it waits and that nothing of it is built. The Coordinator project and its
  three tools have since landed (#15689). That note should be brought up to
  date or deleted; this one does not depend on it.

## Order

1. F1 and R1, desktop first.
2. F2 and R2.
3. F5 and R4.
4. R3.
5. F3, F4 and R5: the three functions and the table, then the computer's
   side, then approvals in threads.

Steps 1 to 4 need nothing outside this repo. Step 5 needs the Slack app
registered and the table's migration, which lives in the private
infrastructure repository (`supabase/README.md`).

## Owner questions

1. **Identity for the relay, with no TeXRA account.** 1.0 removed the
   account on purpose, and the relay does not need one: it needs to know
   which computer takes one Slack user's messages. Slack is the sign-in (the
   person installs the app in their browser); the computer holds only a
   credential for its own mailbox. Recommended: an anonymous Supabase user,
   created when the person presses Connect Slack and never before, **in a
   Supabase project of its own**. In the existing project an anonymous user
   would get the `authenticated` role beside the released 0.40 client's
   surfaces: the sign-up hook lets a user with no email through
   (`supabase/functions/before-user-created/index.ts`), and
   `supabase/functions/get-agent-config/index.ts` accepts any valid user
   token and leaves access to row level security, so every policy written for
   signed-in users would have to be re-read. A separate project also keeps
   message content out of the database that holds usage data. The other
   choices: the same project with every policy and function taught to refuse
   anonymous users, or tokens the relay signs itself, which is our own
   refresh and revocation to maintain.
2. **Does something run when no window is open?** Slack is only answered
   while the desktop app or the background service is up, and the service
   never starts at login. Recommended: ship R5 that way with the offline
   notice, and decide start-at-login from how often the notice is seen.
3. **Is a finished turn an item of "Needs you"?** Recommended: yes, a
   top-level turn only, until its run is opened. Without it the list shows
   only blocked work and the person still has to hunt for results.

## Verified

- Read at the baseline: every file named above.
- Supabase's guides, read 2026-12-19 from the `supabase/supabase` repository
  (`apps/docs/content/guides/`): edge function limits (2 s of CPU, 150 s
  before a response), Broadcast as the recommended way to follow database
  changes, row level security not applied to delete events, Cron, Vault,
  anonymous sign-ins. Slack's Events API page: an answer within three
  seconds, three retries.
- Rendered: the four scenes named at the top, with `tsc` over
  `packages/desktop/tsconfig.tooling.json`, oxlint and oxfmt clean on that
  folder.
- Not checked: how a file tool's approval treats a path outside the project
  root, and whether deleting a run removes its directory today (R4); whether a released client still calls `auth-device`; the
  Supabase Realtime client inside the Electron main process and the service;
  Slack's file upload calls; the extension and the CLI as hosts of R1 to R4.
