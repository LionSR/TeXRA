# Anonymous install-id usage logging (runbook)

Internal. TeXRA clients without an account send usage batches identified by a
random install ID instead of a login. Two edge functions serve usage logging;
anonymous data goes to its own table.

## Layout

| Function       | Owner                                   | Writes to                                     | Callers                    |
| -------------- | --------------------------------------- | --------------------------------------------- | -------------------------- |
| `log-usage-v2` | `X-TeXRA-Install-Id` (lowercase UUIDv4) | `install_usage_logs` (append-only, one table) | current clients, anonymous |
| `log-usage`    | `Authorization: Bearer` login JWT       | `usage_logs`, `subscription_usage_logs`       | already-released clients   |

- Shared: `supabase/functions/_shared/logUsage.ts` (CORS, method, owner
  resolution, JSON parse, batch validation against the function's schema,
  response shapes). Per function: `index.ts` (the
  `logUsageHandler(schema, resolver, store)` it serves), `usageOwner.ts` (the
  resolver), the batch schema (`log-usage-v2/usageBatch.ts`,
  `log-usage/usageValidation.ts`), the store (`log-usage-v2/installStore.ts`,
  `log-usage/legacyStore.ts`), `deno.json` and `deno.lock`.
- `log-usage-v2`: a stray `Authorization` header is ignored; a missing or
  malformed install ID is a 401. The schema is exactly what the current
  client sends; `cost` stores the `listCost` the client priced (a plan's call
  at what it would cost on an API key), so the function carries no catalog.
- `log-usage`: keeps the 0.40 wire's tolerances (nulls, the `relay` route,
  `usedRelay`, `viaChatGptSubscription`, `agentCategory`), and
  `log-usage/equivalentCost.ts` reprices a subscription round the client sent
  at cost 0 from the function's own llm-zoo pin, which stays at 2.0.
- `log-usage`: the bearer token must authenticate (else 401) and the install
  header is never read.
- The released 0.40 client uses `log-usage` and the editor OAuth `auth-bridge`.
  The current app sends usage to `log-usage-v2`.

## Why a separate append-only table

- The legacy tables have an FK to `auth.users` (ON DELETE CASCADE), a "users
  can read own" RLS policy, and 18 dependent views (`byok_spending_*`,
  `relay_spending_*`, `subscription_usage_*`, `editor_usage_*`) that assume every
  row has a `user_id`. 861 install rows had already leaked into them through
  the combined v34-v36 function. A separate table keeps those views correct,
  gives anonymous data no account link, deletes by `install_id`, and lets the
  legacy tables drop whole later.
- The client sends one entry per model call (`reportUsage` in
  `packages/harness/src/agent/runtime/run/pricing.ts`, called once per call with that call's
  usage): deltas, never cumulative snapshots. So the table is an event log:
  one row per entry, `UNIQUE (install_id, batch_id, entry_index)` makes a retry
  a no-op (`INSERT ... ON CONFLICT DO NOTHING`), and the function does a plain
  batched insert with the service client. No upsert RPC, no SECURITY DEFINER
  function, no aggregation SQL. Per-stream totals are a `GROUP BY stream_id`
  query.
- Deliberately not carried over from the legacy tables: the upsert RPCs and
  their `GREATEST`/`SUM` snapshot-or-delta split (`is_relay_delta_client`, which
  exists for old snapshot clients), `used_relay`, `is_multiple_output`,
  `call_count` (every row is one call), and the usage_logs /
  subscription_usage_logs split (the route is the `usage_route` column). An
  optional reporting view over `install_usage_logs` is not included.

## Schema and deployment

For a new environment, apply [the install usage schema](./install-usage-logs.sql)
before deploying `log-usage-v2`. Deploy the function with `--no-verify-jwt` so
its install ID check can handle unauthenticated requests. On an existing
environment, inspect the schema and deployed function version before applying
SQL or redeploying. A function rollback uses its previous deployed revision.

## Completed cutover

On October 3, 2026, the production project applied the install usage schema,
deployed `log-usage-v2`, and returned `log-usage` to JWT-only v37. The
[archived cutover SQL](./archive/install-usage-logs-retire-legacy.sql) moved
873 development-build rows into `install_usage_logs_archive` and restored the
account tables and upsert functions used by 0.40. It is the record of that
one-time cutover.

## Open risks

- This is an unauthenticated service-role write. No per-install rate limit is
  implemented: the function has no rate-limit store, and `logged_at` is
  client-supplied. Add a limit at the edge/gateway if volume warrants it. A batch
  is capped at 1000 entries (the client's queue size).
- Append-only means rows grow per model call, not per run; add retention if
  volume warrants it.
