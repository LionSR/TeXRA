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

The two sites are not disjoint: when a row is read as more than the listing, a
`run.description` or `followup.suggested` row reaches `applyTranscriptRow` and
then the `ASIDE_KEYS` commit check in the same `applyEvent` call. Both update
points still have to stay, because each also serves rows the other never sees —
a listing-only read (`read === 'listing'`) skips the transcript site, and a row
`listingKeyOf` returns `null` for returns before the listing site. So the
_exclusion rule_ is one fact in two spellings that must agree: a new aside kind
(or a rename) has to be added in both, or recency silently diverges between the
listing and the transcript.

## Why it is a note, not a fix

The two spellings are not interchangeable. `ASIDE_KEYS` is over listing keys: a
`run.description` row is keyed by its giver, so the listing-key set names two
keys (`/model`, `/user`) where the transcript site names one event type. The
transcript site is over raw event types. A shared predicate has to pick one
representation and map the other onto it, which is the decision to make first.

**Recommended:** a single owner of "which event kinds are asides" that both the
`ASIDE_KEYS` listing-key list and the transcript-site check derive from, so the
set has one home while each site keeps its own row lookup. A row that reaches
both sites in one call stays correct because each bump is monotonic
(`Math.max(before.lastTimestamp, event.at)` at the listing site, `event.at >
run.lastTimestamp` at the transcript site); keep that when sharing the
predicate.
