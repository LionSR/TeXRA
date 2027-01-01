# Supabase source status

The canonical database migrations live in the private infrastructure
repository (`supabase/migrations/` is untracked here since #9784). The Edge
Functions under `supabase/functions/`, with their runbooks
([Slack relay](functions/slack/README.md),
[usage logging](functions/log-usage-v2/README.md)), remain the canonical TeXRA
Cloud source in this repository until they are moved the same way.

Do not delete or untrack these files merely to prepare a public release. A move
is complete only after:

1. the destination directory or repository exists;
2. every source file has been copied with its original relative path;
3. a file manifest and content hashes match;
4. the destination is access-controlled and backed up; and
5. a restore or deployment dry run has succeeded from the destination.

Only then may a separate public-release change remove the private files from
this repository.

Do not commit any of the following to a public repository:

- project references, service-role keys, access tokens, or provider secrets;
- production user, usage, billing, allowlist, or entitlement data;
- private deployment overlays or incident runbooks.

SQL containing real personal or production data must first be transferred to
the approved access-controlled backup, verified there, and then excluded from
the public release. Reusable schema and migration logic can be evaluated
separately from data-bearing SQL.

## Deploying the Edge Functions

- Merging does not deploy. Every function bundles what it imports from
  `_shared/`, so a change there leaves each function that imports it out of date
  until it is deployed again. Compare the deployed dates
  (`supabase functions list`) with the git history before relying on one.
- Deploy with `--no-verify-jwt`: each function checks its own caller. Without the
  flag the gateway rejects requests the function would accept, sign-in included.
- A function deploy does not run migrations. Apply the migration for a new table
  or RPC first.
- `npm run typecheck` does not cover this folder. Run `deno check index.ts` in the
  function's directory.
- A rule about who may sign up goes in `functions/before-user-created/`
  (`emailPolicy.ts`), which runs for every sign-in provider.
