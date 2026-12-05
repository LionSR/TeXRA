# Ad-hoc / messy-implementation scan 2026-12-05: one backoff fold landed; the rest verified-negative

Date: 2026-12-05
Status: proposed — the record of a scheduled audit. The one finding below
landed in the PR that adds this note; the verified negatives are recorded so
later runs skip the exhausted ground.

Origin: the scheduled audit for the largest ad hoc or messy areas (duplicate
logic, inconsistent patterns, overly complex functions, repeated workarounds).
Four read-only scouts swept all of `packages/*/src` against `main` at `6cba3eb`,
one per class, each told to skip everything already declined in the November–
December notes and in `.agents/docs/refuted-candidates.json`:

1. cross-package duplicate / copy-paste logic;
2. hand-written versions of the standard library, Node, Effect v4 or SQLite;
3. overly complex / long functions and repeated workarounds (largest files first);
4. inconsistent patterns and options for a special case, plus silent degradation.

Three of the four came back verified-negative with evidence (below). The
duplication scout found exactly one genuine surviving theme, taken here.

## Landed in the PR that adds this note

### One owner for "ceiling an exponential backoff"

The capped-exponential-backoff `Schedule` — grow by an inner schedule but never
wait longer than a fixed ceiling, written
`Schedule.min([<inner backoff>, Schedule.spaced(<cap>)])` — was open-coded at
five sites across two packages. The repo already has a backoff owner
(`packages/harness/src/utils/core/backoffSchedule.ts`) that owns the other two
backoff formulas (`randomizedExponentialBackoff`, `jitteredExponentialBackoffMs`),
but this "cap via `Schedule.min` + `Schedule.spaced`" shape — a non-obvious idiom,
since `min` takes the _shorter_ of the two delays so the fixed `spaced(cap)` wins
once the inner delay grows past it — was not among them, so it got copy-written.

Added `cappedBackoff(inner, cap)` to that module (re-exported from the
`/plugins` surface beside `randomizedExponentialBackoff`, so the two app sites
reach it), and routed all five sites through it:

- `packages/harness/src/controllers/session/currentValues.ts:54` — the
  change-feed read retry (250 ms doubling, ≤ 30 s).
- `packages/harness/src/controllers/session/storeConnection.ts:30` — the busy
  read/transaction retry (5 ms doubling + jitter, ≤ 250 ms).
- `packages/harness/src/effect/requestAnswerer.ts:50` — the decision-record
  retry (100 ms doubling + jitter, ≤ 30 s).
- `packages/texra/src/controllers/server/client.ts:837` — the service reconnect
  schedule (500 ms doubling, ≤ 10 s).
- `packages/texra/src/telemetry/UsageLogService.ts:513` — the usage-flush
  backoff (`randomizedExponentialBackoff(FLUSH_INTERVAL)`, ≤ `MAX_RETRY_DELAY`).

Behaviour-preserving: `Schedule.min([inner, Schedule.spaced(cap)])` is
reproduced exactly with the inner schedule passed in (the five differ in base,
ceiling and inner shape — plain `exponential` ×2, `exponential().pipe(jittered)`
×2, `randomizedExponentialBackoff` ×1). The per-site stop conditions
(`Schedule.upTo(...)`) stay at the call sites; they are not part of the shared
shape. Net +26 code LoC (mostly the new documented helper; the five call sites
are net-flat apart from one import line each), and the backoff vocabulary is now
whole in its owner — the win is one owner for the idiom, not raw LoC.

## Verified negatives (with the evidence, so the classes are not re-mined)

### Hand-rolled standard library / Node / Effect / SQLite — none

A sweep of all ~1100 source files found no hand-rolled implementation of
anything a Node builtin, an Effect v4 API or an already-present dependency
covers. Confirmed in use, not hand-rolled: `Stream.debounce` (4 sites, no timer
debouncer), `Schedule.exponential`+`modifyDelay`/`jittered` for backoff (no
`while (attempt < max)` loop exists), `structuredClone` and
`safe-stable-stringify` (no hand key-sorting stringifier), `Arr.partition` /
`Effect.partition` / `Map.groupBy` / `Arr.chunksOf` / `Arr.zipWith` /
`Stream.zipWithPrevious` (no hand group-by/partition/chunk/zip), `pathe` +
`node:path` for path math, Effect `Semaphore` behind `withPerKeyLane` (the keyed
lifecycle is the only added part), `IgnoreFile.gitignore` from `@effect/platform`
for walks, `postal-mime` + `ipaddr.js` for eml/IP. A grep for a hand-written
utility layer (`clamp|range|flatten|uniq|zip|chunk|debounce|throttle|retry|
deepEqual|deepMerge|pick|omit|groupBy|partition|sleep|delay`) returned zero.
The deliberate exceptions stand: `filePathOfFileUrl` (browser-safe
`fileURLToPath`, returns null instead of throwing) and `jsonValue.ts`'s
`JSON.parse(JSON.stringify(...))` shape-normalizer (not a clone).

### Complex functions / workarounds — none fixable without a banned shape

The ten largest source files were read in full. The area is already table-driven
(`EXECUTION_ROUTES`, `GOLDEN_SCENARIOS`, `RUN_MODEL_REASONS`) and helper-backed.
The only recurring idioms found were sub-threshold or coupling-costly:

- "price the turn, then report the same usage" (`ModelInvoker.ts:327`/`605`,
  `run/modelCall.ts:72`): `priceTurnUsage` stamps a durable row; `reportUsage`
  is list-price telemetry that writes no row — two intentionally separate sinks
  (`pricing.ts:1-6,87-94`). Merging couples them for ~7 lines; declined.
- "make an orphaned run top-level" (`sessionViewUpdate.ts:840`/`985`): the
  genuinely shared core is two lines; the parentId clear differs
  (conditional/self vs unconditional/child). A helper needs a flag; net ~0.
- `googleInteractions.ts`'s repeated `new ModelError({ kind:'invalid-request',
  message })`: each message is a distinct per-site fact; a table column would be
  special-case-as-data (banned).

### Inconsistent patterns / options / silent degradation — none

`catch {}`: zero matches in any package `src/` (the scouts' scope); two sites
exist in CLI dev scripts (`packages/cli/scripts/validate-run.mjs:492`,
uncommented, and `packages/cli/scripts/build-bundle.mjs:151`, inside a
generated-script string literal) — neither shipped runtime code, but recorded
here so a future audit re-checks them rather than trusting a "zero" claim.
`catchDecoding`: four sites, all over external/network/subprocess responses
(`updateChecker.ts:165` brew stdout, `jwtDecode.ts:17`, `chatgptProvider.ts:141`,
`xaiProvider.ts:117`), none over persisted data. Event-dropping `default: return`: zero matches. Ownership probes
(`reasoningChoice`, `modelSettings`, the model/route error owners,
`defineSubscriptionProvider`, `RUN_MODEL_REASONS`) each resolved to a single
documented owner. `HistoryQueryRefused.reason` looked like a message-not-kind
but is branched on at `queryAction.ts:55` — a real kind.

## Standing conclusion

The scanned debt classes remain near-exhausted, as the 2026-11-25, 2026-12-03
and 2026-12-04 runs found. The `check:fact-spread` and api-report gates hold
two classes shrink-only, and the daily cadence lands the large themes as they
appear. The one genuine finding this run (the backoff fold) is small but clean;
no audit-PR-sized behaviour-preserving consolidation survived verification.

## Still open (carried forward)

The one open inconsistency carried forward is still the string-sort order
decision recorded in
[`2026-12-04-audit-near-exhausted-and-string-order-decision.md`](2026-12-04-audit-near-exhausted-and-string-order-decision.md):
twelve `localeCompare` listing sites, seven `Order.String`, and ~10 bare-default
`.sort()` sites, where flipping locale↔code-unit changes observable order. It
needs the owner's call, not a refactor.
