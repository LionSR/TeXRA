# Remainders of finished plans

Date: 2026-12-16
Status: proposed

Origin: this note holds what four finished plans and one deleted planning
snapshot still left open. The plans were the third round of the design
red-flag audit, the design that stores an agent's data as one row per
fact, the third comparison of the harness against two peer agents (one
with durable runs, one tuned for DeepSeek), and the target designs for the
ten costliest tech debts. The snapshot was the order of open proposals
taken on 2026-11-19. Almost all of each has landed, so the five notes were
deleted; their text is in git history. Each item below was checked against
the tree on 2026-12-16 and is written to be read without them.

## Open

1. **A chat round that starts a new run in place of a resume.**
   `StartOptions.continues`
   (`packages/harness/src/shared/session/runtimeRequest.ts`) names the
   earlier run a new chat run follows. It has one producer: the CLI chat
   (`packages/cli/src/chat/chatSessionController.ts`) sets it to the
   previous round's root when a round starts a new root run. Its one
   effect in the harness is that the new run takes the earlier round's
   human grants (`packages/harness/src/agent/runtime/rootLaunch.ts`). An
   option with one producer is a special case of a start. Whether such a
   round should resume the previous root instead, a failed one included,
   which would delete the option and the grant copy, is a product
   decision. The owner's call; no design was written.

2. **Two status types for one script call.** `ScriptCallStatus`
   (`packages/harness/src/shared/transcript/scriptStage.ts`) has nine
   values and is what a transcript row shows; `ScriptCallOutcome`
   (`packages/harness/src/agent/runtime/scriptRun.ts`) has four and is
   what the script's own result card says. Both are read from the same
   call's rows by two `statusOf` functions that share no code, so a new
   result state has to be added twice. A possible shape is one reading of
   a call's rows, with the transcript adding only what it learns from the
   child run. Nobody owns this.

3. **The server functions exist in two copies.** The server half of the
   released 0.40 contracts (the functions under `supabase/functions/`)
   lives on two branches whose copies have diverged. The owner decides
   which copy is the deployed one and where the functions live from then
   on; the other copy is then deleted. Nothing in the tree can answer
   which one is deployed.

4. **Sign-up when a GitHub account's age cannot be read.** The rule is
   decided in two places that disagree. `checkGitHubAccountAge`
   (`supabase/functions/before-user-created/emailPolicy.ts`) refuses a
   missing creation date. Its caller
   (`supabase/functions/before-user-created/index.ts`) never passes one:
   when GitHub does not answer it logs a warning and allows the sign-up.
   So the branch that refuses a missing date cannot run. The owner
   decides whether an unknown age allows or refuses; the rule then lives
   in the policy function alone and the caller's branch goes.

5. **Context updates name a prompt section by a key the model never
   saw.** `promptLines` and `stepInstructions`
   (`packages/harness/src/agent/prompt/PromptBuilder.ts`) key each
   plugin's section as `<id> plugin`. When a later step's section text
   differs from what the model was told, the new text is appended and the
   earlier text is not withdrawn, so both stand. When a section
   disappears, the model reads "The earlier `<id> plugin` instructions no
   longer apply", a name that appears nowhere in the prompt it was given.
   The fix is a prompt wording decision (for example a heading the
   section carries in the prompt, repeated in the update, and a line that
   withdraws a replaced section), so it is the owner's, reviewed as the
   final resolved prompt.

6. **Row-kind versions go back to 1 at the storage freeze.** Thirteen row
   kinds in `packages/harness/src/shared/schemas/rowVersions.ts` are
   above version 1 (`tool.result` is at 7), all from changes made before
   any release whose stores people keep. Before that release the owner
   sets the freeze date, and in the same change every kind's version
   returns to 1, so the released format starts clean. This is valid only
   while no released build has written the higher versions; after the
   freeze a version only goes up. The earlier plan also dropped lists of
   retired row kinds and a retired plugin fact at this step; those lists
   are gone, since a retired kind is now deleted outright. Neither the
   release steps nor the harness guide records the step yet.

7. **A script's own awaits as its call order.** The dispatcher
   (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`) places
   a script's calls in the order they were issued and makes a `barrier`
   call wait for every call placed before it (the `places`, `barrier` and
   `since` state, about 25 lines). A script already states its order: it
   awaits what must finish first and starts together what may overlap.
   The simpler rule is that inside a script the guest's awaits are the
   order, a call takes one slot of the concurrency window unless its lane
   is `own`, and no barrier applies. Two risks to check first: one script
   can then show several approval cards at once, and a plugin tool may
   rely on the barrier to run alone. The tool description already says
   what happens today, so this is a choice, not a fix. The owner's call.

8. **The dispatcher is one 867-line file doing three jobs.**
   `packages/harness/src/agent/runtime/loop/toolUseDispatch.ts` runs one
   call, schedules a response's calls, and serves a script's calls. The
   target keeps behaviour and splits by owner: a per-call module with an
   explicit record for one attempt and four functions (run a call, resume
   one, skip one, end what was left without a result) that take the run
   cell, the step and the response id as data; one scheduler that takes
   the list of calls to replay, which the response path passes empty; and
   the script's entry as a scoped value that owns the fibers of its
   nested calls, with one finalizer that ends what the script left on any
   exit but interruption. The 1.0 release requirements list this in their
   order as not done.

9. **The wire suites build server-sent events by hand.**
   `packages/llm/test/api/AnthropicMessages.vitest.ts`,
   `packages/llm/test/api/OpenaiResponses.vitest.ts` and
   `packages/llm/test/llm/GoogleInteractions.vitest.ts` (1,766 lines
   together) write each provider's event stream as literals, which pins
   the suites to our reading of the wire, not the provider's.
   `packages/llm/test/api/WireContract.vitest.ts` already replays
   recorded cassettes. The plan is to express a hand-built case as a
   recorded cassette plus the one change the case is about, and delete
   the hand-built helpers. It waits on item 10: there is too little
   recorded to replace them yet.

10. **Cassettes recorded with provider keys.** A live run under
    `LLM_RECORD=1` (`npm run test:live`,
    `packages/llm/test-live/support.ts`) records what replay then
    serves. Only two cassettes exist, both a rejected credential
    (`packages/llm/test-live/cassettes/anthropicMessages/rejected-credential.json`
    and its Google counterpart); none for OpenAI Responses, and none of a
    successful turn on any route. Recording needs each provider's key,
    which only the owner holds. The cases planned first are for OpenAI
    Responses: a background operation, a cancel, a file upload and a
    rejected credential.

### Owner decisions the planning snapshot still listed

Every other decision the snapshot listed is either stated by a note that
remains, is one of the items above, or no longer has code behind it.

- Whether the shared CI action reads the inline tool allowlist.
  `.github/workflows/claude-code-review.yml` sets `CLAUDE_ALLOWED_TOOLS`
  in its environment and passes the action no preset, while the other
  three agent workflows name a preset from
  `.github/automation/allowed-tools.json`. Only the action's owner can
  say whether it reads the variable; if it does not, the review runs
  with the action's default tools and the list is dead text. Either way
  the review's list moves into the preset file.
