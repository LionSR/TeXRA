# History lowering in the three provider codecs: open items

Date: 2026-11-14
Status: proposed
Origin: two findings of the scheduled code-debt and SDK-readiness audits of
2026-11-14. The second, the recovery steps of the reply-document extractor,
went with the document pipeline (#15229). This note keeps what is open of
the first; the audit's text is in git history.

## Open

1. **The declined shared history-lowering walk is not recorded.** Each
   codec turns the provider-neutral history of a turn into its provider's
   request items: `invocationBody` in
   `packages/llm/src/api/anthropicMessages.ts` (messages grouped by role),
   `lowerMessages` in `packages/llm/src/api/googleInteractions.ts` (a flat
   list of steps) and `lowerMessages` in
   `packages/llm/src/api/openaiResponsesLower.ts` (one item per part). An
   audit called this one walk written three times. Read closely, the
   decisions the three share are already single functions (`replayableHistory`
   and `systemUpdateText` in `packages/llm/src/message.ts`,
   `parseOutboundToolArguments` in `packages/llm/src/api/transport.ts`,
   `sameModelOrigin` in `packages/llm/src/protocol.ts`, and the pairing of
   each tool result with the call it answers). What repeats is the skeleton:
   a loop over messages, a branch on four roles and a branch on three part
   kinds, about 25 lines per codec. Inside the branches nothing is shared:
   where a system message may sit, how results group (per message, per
   group, per part), what evidence reasoning needs, how attachments lower.
   Two designs were compared and declined:
   - A shared walk with a table of handlers per provider removes 60 to 75
     lines and adds about 45. Its handlers need the next message
     (Anthropic's system rule), the previous output item (Google's join) and
     per-group or per-result results, so the interface gains a context
     argument per quirk, and a switch the compiler checks for exhaustiveness
     becomes a table.
   - A normalized intermediate list the three lower from is a second copy
     of what the neutral history already is, and the grouping the providers
     disagree on has to be lost or carried along.

   What is left: add the entry to `.agents/docs/refuted-candidates.json`, so
   the next audit does not raise it again, with its reopening condition (a
   fourth protocol gives the shared walk four callers). Any change to a walk
   must leave every lowered body byte-identical, since prompt-cache hits
   depend on identical prefixes (`packages/llm/src/api/continuation.ts`).

## Checked and left

- **`selectAvailableDelegationModel` called twice per launch**
  (`packages/harness/src/agent/runtime/delegation/delegationAvailability.ts`).
  Two decisions: the launch checks the model the call asked for; the second
  call runs only when a person picked another model at approval, after a
  wait in which availability can change, and its error has different text.
  Giving the two results one shape changes wording a model and scripts read.
