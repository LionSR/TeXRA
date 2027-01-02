# The "asides do not mark a run active" rule has two owners

Found on 2027-01-02 by a scheduled audit, reading the session-view fold. Not
reproduced as a bug; the two owners agree today. Recorded because fixing it
cleanly needs a small representation decision, and it sits beside the frozen
run-loop/view-fold boundary.

## The two owners

`run.lastTimestamp` (the recency/sort fact) must not advance for rows that are
about a run rather than work of it: a title and the suggested next messages,
plus the charge that shares a title's commit. That exclusion is written twice,
over two different row representations, in
`packages/harness/src/shared/session/sessionViewUpdate.ts`:

- `applyEvent` excludes by listing key: a commit held in `work.latest` under an
  `ASIDE_KEYS` entry (`run.description/model`, `run.description/user`,
  `followup.suggested`; the constant is near line 691).
- `applyTranscriptRow` excludes by event type: `event.type` of `'run.description'`
  or `'followup.suggested'`.

The two sites cover disjoint row sets (listing commits vs. transcript rows), so
both update points stay. But the _exclusion rule_ is one fact in two spellings:
a new aside kind (or a rename) has to be added in both or recency silently
diverges between the listing and the transcript.

## Why it is a note, not a fix

The two spellings are not interchangeable. `ASIDE_KEYS` is over listing keys,
where one `run.description` event expands to two keys (`/model`, `/user`); the
transcript site is over raw event types. A shared predicate has to pick one
representation and map the other onto it, which is the decision to make first.

**Recommended:** a single owner of "which event kinds are asides" that both the
`ASIDE_KEYS` listing-key list and the transcript-site check derive from, so the
set has one home while each site keeps its own row lookup. Confirm the two row
sets stay disjoint for `run.position` (which can produce both a standing and a
transcript row) before sharing the predicate, so the `Math.max`/`>` guards stay
idempotent.
