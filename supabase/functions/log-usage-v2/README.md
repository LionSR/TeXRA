# Usage logging under an install ID

TeXRA has no accounts. Its clients send usage batches under a random install ID.

| Function       | Owner                                   | Writes to                               | Callers                    |
| -------------- | --------------------------------------- | --------------------------------------- | -------------------------- |
| `log-usage-v2` | `X-TeXRA-Install-Id` (lowercase UUIDv4) | `install_usage_logs`                    | current clients, anonymous |
| `log-usage`    | `Authorization: Bearer` login JWT       | `usage_logs`, `subscription_usage_logs` | released 0.40 clients      |

- **`log-usage` stays as 0.40 needs it**: its wire tolerances, its JWT check and its
  llm-zoo 2.0 pin, from which `equivalentCost.ts` prices a subscription round sent at
  cost 0.
- **`cost` in `log-usage-v2` is the client's**, at list prices, so the function
  carries no catalog.
- **The table is an event log**, one row per model call. A retried batch conflicts
  on `(install_id, batch_id, entry_index)` and inserts nothing. Totals are a
  `GROUP BY stream_id`.
- **It is separate from the older tables on purpose.** Those have a foreign key to
  `auth.users` and dependent views that assume every row has a `user_id`.

## Deploying

For a new environment, apply [`schema.sql`](./schema.sql) before deploying
`log-usage-v2`. On an existing one, inspect the schema and the deployed version
first. The production tables were cut over on October 3, 2026.

## Open risks

- This is an unauthenticated write with the service role, and `logged_at` comes from
  the client. There is no rate limit: add one at the gateway if volume warrants it. A
  batch holds at most 1000 entries.
- Rows grow with every model call. There is no retention rule.
