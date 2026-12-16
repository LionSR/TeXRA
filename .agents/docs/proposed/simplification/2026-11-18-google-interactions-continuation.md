# Google Interactions, a turn stopped at the decode limit: open items

Date: 2026-11-18
Status: proposed
Origin: a finding of 2026-11-18 in the Google route of `packages/llm`. Its
first step landed with it: a turn the API stops at the decode limit fails
with its own message and `retryable: false`, where it used to be resent
whole. This note keeps the design decision and a related finding, both
waiting on one live capture.

## Open

1. **`incomplete` is not a completed status.** The API's `incomplete`
   ("completed, but contains incomplete results, e.g. hitting max_tokens")
   is not in `COMPLETED_STATUSES`
   (`packages/llm/src/api/googleInteractionsWire.ts`), so a Gemini turn that
   reaches `max_output_tokens` fails instead of ending with `finishReason:
   'length'`, as the other protocols' turns do. Mapping it needs a live
   capture, to confirm the stream closes its steps before the terminal
   event.
2. **A turn that needs a continuation request has no design.** The Gemini
   Interactions API can end a streamed interaction with status
   `requires_continuation` and a `continuation_token`: the response reached
   the per-request decode limit and needs at least one more request. The
   route (`packages/llm/src/api/googleInteractions.ts`) sends
   `automatic_continuation: false`, so a turn owns exactly one request and
   such a turn fails. What `@google/genai` 3.6.0 and the API reference say
   about continuing (read 2026-11-18):
   - Each hop is its own interaction with its own id, holding only that
     hop's output. With `store: true` the next hop sends the token with
     `previous_interaction_id` set to the hop that issued it and no `input`;
     with `store: false` it resends the original `input` with the token.
   - Every hop prefills the conversation and the generated prefix again, so
     input tokens are billed on every hop. A hop's own `usage` covers that
     hop alone.
   - The final hop's id is the one the next turn chains on.

   Two designs:
   - **Continue inside the Google call.** The route opens the next hop and
     joins the hops into one turn: an index offset per hop, one identity
     (the final hop's id), usage summed, and a text or thought step split
     across the hop boundary joined. One owner and no harness change, but
     each hop is a billed request that no `model.message` attempt row
     precedes, against the run loop's write points
     (`packages/harness/AGENTS.md`, "Run loop architecture"), and a failure
     after a hop loses billed output.
   - **A typed outcome the run loop continues.** The turn ends with a new
     finish (partial content plus the token); `ModelInvoker` records it and
     sends the next hop as another attempt of the same invocation, so every
     billed request has its row. This touches the turn contract
     (`TurnResultSchema`, `packages/llm/src/turn.ts`), the request (a token
     input), the invocation rows
     (`packages/harness/src/shared/session/inFlight.ts`) and how the partial
     content of hops joins into one assistant message.

   The decision: whether a follow-up request a provider requires inside one
   turn may skip the attempt row (the first design, far smaller), or is an
   attempt like any other (the second, which keeps the contract). Neither
   should land without a live capture of a `requires_continuation` stream:
   whether step indexes restart per hop, whether a step is split across the
   boundary, and how often the limit is reached for the models we bind.
