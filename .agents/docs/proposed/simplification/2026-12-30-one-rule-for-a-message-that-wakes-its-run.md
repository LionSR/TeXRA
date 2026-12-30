# One rule for whether an unread message wakes its run

Found on 2026-12-30 by reading the code. Not reproduced in a running app.

## The problem

Two places decide whether a queued message continues its run by itself:

- **What acts:** `needsWake` (`packages/harness/src/agent/followUp/FollowUpReader.ts`).
  Only a person's Stop holds a message back (`heldByStop`).
- **What is shown:** the session view's update
  (`packages/harness/src/shared/session/sessionViewUpdate.ts`). It also marks a
  message `interrupted` when it was queued before any `run.end` that is not
  `completed`.

They disagree when a run fails with an unread message, for example one sent to
an external coding agent during the turn that fails. The registry wakes the run
for the message, but until the new activation is recorded the view says the
message waits for the person and the run is at rest (`atRest`).

Readers that act on the first `atRest` then answer too early: the coordinating
agent's `wait` and its automatic report get the old failure, and the Slack inbox
can post "The task failed." for a run about to answer.

## The change

Ask `heldByStop` alone in the view: delete `cutThrough` and the
`recorded.end !== work.record.end` trigger that serves it, and correct the
comment on `QueuedMessageSchema.interrupted`.

## What needs a decision first

`unattendedWork` reads the same mark, so the change also decides what
`resumePending` starts when a project opens again. A run that failed, reached
its spending cap or was released with a message unread would then resume with
nobody asking. A live process already does that, but on reopening it can spend
money, and a run that fails each time would be tried at every open.

Choose one of these:

1. The message wakes the run in both cases. The change above is enough.
2. A failure or a cap holds the message for the person in both cases. Then
   `needsWake` takes the view's clause, and an external agent's failed turn no
   longer starts the next one.
