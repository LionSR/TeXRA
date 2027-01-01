# Two facts a resumed run reads wrong

Found on 2026-12-31 by reading the code, and left out of the stop, cap, feed and
effort fixes of 2027-01-01. Neither has been reproduced in a running app.

## The run's `backend` says more than it does

`run.config` records the backend a run is bound to (`RunBindingSchema`,
`packages/harness/src/shared/schemas/runInput.ts`), so that "a preference turned
on since never changes its billing" (`decideRoute`,
`packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`). A check over
7200 combinations of model, plan and key found no case where its plan filter
changes the route. A restart does move a run to a plan signed in to since.

**Recommended:** delete the plan filter and the stored field. What is left of the
rule, that a conversation cannot change to a model with another conversation
format, is read from the provider of the model the run records.

**Needs a decision:** whether a run should keep paying the way it started. If it
should, the field has to record the plan, not the provider, and the rule has to
be written for the first time.

## Tools given to `start({ runTools })` are gone after a wake

`resumeForInput` (`packages/harness/src/controllers/session/resumeRun.ts`) opens a
run for a queued message with no options, so a run started with its own tools
answers that message without them. Only an app built on the SDK can pass such
tools. The registry already keeps a client's API keys for each run (`useKeys`),
and could keep these tools beside them.
