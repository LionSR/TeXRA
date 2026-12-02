# The largest design problems: what the 2026-12-02 evening sweep left open

Date: 2026-12-02
Status: proposed

## Approvals and requests

The part over how a run asks a person and what it may do unasked: the
request set (`packages/harness/src/shared/schemas/request.ts`), opening and
answering requests (`packages/harness/src/agent/runtime/requests.ts`), the
tool guard (`packages/harness/src/agent/runtime/loop/toolGuard.ts`), a
run's grants (`packages/harness/src/agent/runtime/runGrants.ts`) and the
session's request handling
(`packages/harness/src/controllers/session/SessionRequests.ts`). The
problem it looked for is a fact about a request or a grant decided in two
places. Landed:

- The policy's reading for an operation is `operationPermission`
  (`requests.ts`), an Effect over the owners `workAutoApproved` already
  reads, answering with the policy's own `ApprovalDecision`. It was a
  member bolted onto the `Approvals` service at the composition root
  (`ApprovalsWithPermission`, built by `sessionPermission`) that answered
  `'ask'` for the policy's `'present'`. The guard's one-caller
  `askCommandApproval` is part of `commandApproval`.
- `liveToolGates` no longer returns the policy its one caller dropped.
- What only the session's request handler reads (`narrows`, `policyEdit`,
  `setPolicy`, `writeRejection`) is file-local there; `setPolicy` lost its
  pass-through `decide`; a decision reads its pending request once.
- `runApprovalQueue.ts`, which holds no queue, is `runGrants.ts`.

Open, in the order worth taking:

1. **A person's answer to a request of a run nobody drives is held in
   memory to land after the activation.** `RunRegistry` keeps a map of
   held answers (`holdAnswer`, `takeAnswers`, `dropAnswer`,
   `packages/harness/src/agent/runtime/runRegistry.ts:269-286`); the
   handler holds, resumes, waits for the opening and drops it again on
   every way out (`SessionRequests.ts:272-292`); the activation writes the
   held answers behind `run.activate` (`loop/runLoop.ts:207`), and the
   activation transaction filters them out of its cancellations
   (`packages/harness/src/agent/runtime/makeRunHistory.ts:347`). All of it
   exists because a resumed call takes only an answer decided after the
   run's latest activation (`resumedAttempt`,
   `packages/harness/src/shared/session/inFlight.ts:400`). Proposed: the
   handler commits the person's `request.decided` at once, as it does for a
   held run, and `resumedAttempt` takes a non-cancel answer decided after
   the request opened and while no lifecycle read it, so the map, the
   activation's answered rows and the cancellation filter go. It needs a
   decision first: today an answer committed during an earlier lifecycle
   that no call acted on is dropped and the call asks again, and the new
   rule would act on it.
2. **A hook's `allow` is denied on a host that cannot prompt.**
   `decideApproval` (`requests.ts:118`) returns the no-prompt denial
   (`:139`) before it reads a hook's `allow` (`:143`), so under `ask` a
   `PreToolUse` hook that allowed a call still denies it in a headless run,
   though the function's comment says a hook's `allow` answers what is
   left. Either the comment or the order is wrong; which one is a policy
   decision, and changing the order changes which calls run headless.
3. **A retry's `credentialFailure` only picks a denial's words.** It is
   computed from the payload (`credentialSwitch !== null`, `requests.ts`
   `answerFor`) and read once in `decideApproval` (`:124`): under `yolo`
   or with no prompt it chooses between two deny reasons, and under `ask`
   with a prompt both cases present. A field that selects a message is a
   message. Dropping it changes the reason a headless or `yolo` run's
   failed retry records, so it waits for an owner who wants that wording.
4. **The surfaces' answer table restates the harness's without its
   types.** `REQUEST_ACTIONS`
   (`packages/texra/src/shared/session/surfaceDecision.ts:64`) gives each
   kind its `y` decision and decline, and is checked only against the kind
   list; nothing ties a `y` to the answers `REQUEST_ANSWERS` lets that kind
   take (`DecisionOf<K>`). Tightening its `satisfies` to `DecisionOf<K>`
   per key would make a drift a compile error. It touches the module
   every surface's request card reads, outside this sweep's area.
5. **Still open from 2026-12-01:** a background child's receipt says
   `user-approved` for a delegation nobody was asked about
   (`packages/harness/src/agent/runtime/delegation/AgentTool.ts:519`).
   It changes what the model reads back.

Checked and left:

- `answerFor`'s switch over the payload kind (`requests.ts:289`) beside
  `operationOf`'s (`:213`). Reading "is it an operation" from the resolved
  operation would delete the switch, but a `bash` request opened without
  its operation would then ask as a question rather than as a person's
  operation; the guard always names one, so the switch stays as the
  stated rule.
- The three callers of `operationPermission` that open a request when it
  presents (the guard, the tool edit, plugin trust) and the proposal flow.
  Folding "allow unasked, deny without a row, else open" into
  `CallRequests.open` would change stored rows: a request the policy
  answers at the door writes `request.opened` and `request.decided`, while
  an operation the policy allows beforehand writes none. `openRequest`
  re-reading the policy after `operationPermission` presented is not
  redundant: a grant turned on between the two reads answers the request
  as it opens.
- `decideRequest` beside `Approvals.decideUnder`: both check that the
  request is open and append its decision, but `decideUnder` also writes
  the grant's rows in the same transaction, and routing a plain decision
  through it would add a grants read to every decision.
- `requestAnswerer.ts` checking `answerMismatch` before the session checks
  it again: the first turns a handler's unusable answer into a denial, so
  the session's rejection never starts the twelve retries.
- `ApprovalGrants.limit` as a one-value flag: recorded on 2026-11-27 and
  2026-11-28, still a row-version change for a name.
