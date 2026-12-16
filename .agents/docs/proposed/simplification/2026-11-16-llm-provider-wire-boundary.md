# The llm provider wire layer: open items

Date: 2026-11-16
Status: proposed
Origin: a scheduled structural-debt audit of `packages/llm/src/api` (the
Anthropic, OpenAI Responses and Google adapters and the shared turn, message,
transport and error layer) on 2026-11-16. Its cheap findings landed with it;
this note keeps the one that waits on a live capture and the convergences it
declined. The audit's text is in git history.

## Open

1. **OpenAI's background submit reads a stream for one event.** The create
   call in `packages/llm/src/api/openaiResponses.ts` always sets
   `stream: true`, and the `submit` of its `backgroundLifecycle` then opens
   the async iterator under `Effect.acquireRelease` and calls
   `iterator.next()` once to read the acceptance event, with a finalizer
   order (close, then abort on success) that has to hold. Google's
   background submit in `packages/llm/src/api/googleInteractions.ts` sends
   `stream: false` and awaits a plain promise. A non-streamed OpenAI create
   would delete the iterator block (about 20 lines) and the ordering rule.
   It is a wire-behavior change, so it waits on a fact. The openai 7.60.0
   declarations show a non-streamed create returns a `Response` with the
   `id`, `model` and `status` the acceptance reads. They do not say whether
   a response created without `stream` can afterwards be observed with
   `responses.retrieve(id, { stream: true })`, which is how `observe` reads
   every background turn. A live capture has to answer that; if it cannot be
   observed, `observe` needs a polling path, which is larger than the block
   this deletes. The proposal for discounted completion windows needs the
   same answer, so one capture decides both. Land it as its own commit under
   a "Needs your eye" line. Routing the submit through the shared stream and
   taking one event was declined: it reverses the finalizer order.

## Checked and left

- **The three provider model entries and the two `filesApiUploads` call
  sites behind an SDK-client port.** Each entry's client, auth wrapper and
  headers differ; `filesApiUploads` (`packages/llm/src/api/uploadCache.ts`)
  is already the shared module, with the per-SDK create, remove and decode
  at each binding. A port with an adapter per provider is larger than what
  it replaces.
- **The session-token retry pair.** The authorized path runs the same
  Effect again on a new token; the WebSocket path
  (`packages/llm/src/api/openaiResponsesWebSocket.ts`) reopens and resends
  on a new connection (`ScopedRef.set`). Not one operation.
- **The three evidence guards of the history-lowering walks.** Each carries
  its provider's constraints and its own diagnostic message, which a shared
  guard would drop.
