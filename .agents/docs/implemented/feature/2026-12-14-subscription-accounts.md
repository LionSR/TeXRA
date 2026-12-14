# Several accounts per subscription, and switching between them

Date: 2026-12-14
Status: implemented

A person can hold more than one account of the same plan: a personal ChatGPT
plan and a Business or Edu workspace, or two Grok accounts. TeXRA kept one
session per plan, so changing accounts meant signing out and in again, and
for ChatGPT that sign-in could fail permanently (below). Each plan now has an
account list with one account in use, built once in the subscription
coordinator so every sign-in plan gets it.

Written at `main` `493cdff5a5` and revised to what landed. It reverses one
line of
[a subscription is a credential](../../proposed/feature/2026-11-17-subscriptions-as-credentials.md):
"Several accounts per plan with rotation" was listed as not proposed because
nobody had asked. The owner asked on 2026-12-14. Rotation stays not
proposed.

## The failure that started this

Signing in to ChatGPT could stop on OpenAI's page with
`3p_login_workspace_scope_denied` ("This app is only available to members of
its workspace"):

- The first sign-in registered a client (`client_id=dynamic_agent_client`)
  and stored the issued id under `auth.chatgpt.registration`. That record
  outlived sign-out, and every later sign-in authorized as that client.
- OpenAI binds an issued client to the account and workspace that registered
  it. When the person picked another account or workspace on OpenAI's page,
  OpenAI showed the error on its own page and never called back, so the
  sign-in waited for its 10-minute timeout and every retry sent the same
  client id.

opencode (#56298, fixed by #64945), Dictator (#217), tvbox-silicon (#3197)
and openleo (#4) had the same failure, with the same cause. #15524 stopped
the reuse. This change makes the reuse OpenAI asks for possible again, for
the one case where it is safe: a sign-in again to an account the person
picked by name.

## OpenAI's rules this follows

From OpenAI's token-sharing pages (accounts and sessions; registration and
sign-in; errors and recovery):

- "Your app needs to manage multiple account registrations so users can
  choose an existing ChatGPT account or add another." **Add account**
  registers a client; the person chooses the account on OpenAI's page.
- "When signing in again to the same account on the same host, reuse the
  registration's issued `client_id` and stable `ext_agent_host_id`." Send a
  saved email as `login_hint`; "omit your app's `agent_name_hint` from
  reauthorization requests." **Sign in** on a listed account does that, and
  a grant for any other account is rejected and stores nothing.
- Sign-out: stop requests, revoke, then "retain its account/client mapping
  and this host's ID for a later sign-in." Sign-out keeps the account listed
  as signed out, with its client id, and never deletes the host id.
- "Keep each registration's basic account info, issued client ID, and
  credentials separate"; "never overwrite another account registration's
  credentials." One record per account.
- "OpenAI does not silently switch the request to another billing path."
  Neither does TeXRA: no rotation, and a rejected account stays in use until
  the person acts.

## How it works

One mechanism, in `SubscriptionOAuthCoordinator`
(`packages/llm/src/oauth/SubscriptionOAuthCoordinator.ts`), which every
sign-in plan runs through. A provider policy adds only `accountOf`, the
identity a grant names.

### Records

Per plan, in the process credential store:

- `auth.<plan>.account.<key>`: one account. Either its session (the fields a
  session held before), or, once it was signed out or the provider ended it,
  `{ signedOut: true }` with its email, workspace id and issued client id.
  `key` is the first 16 hex digits of the SHA-256 of the identity, so file
  names carry no email.
- `auth.<plan>.active`: the key of the account in use.

The identity is the provider's to name. ChatGPT uses the ID token's subject
with the workspace (`chatgpt_account_id`), since OpenAI binds a client to
both. Grok uses the token subject. Signing in again to a stored account
replaces its record.

One file per account, not one file holding the list. Every host shares the
credential directory (`packages/harness/src/platform/defaults/fileSecrets.ts`),
and a refresh rotates a single-use refresh token. With one shared file, a
refresh of account A in one process and a sign-in of account B in another
would each rewrite the whole list, and one would lose the other's write. With
one file per account, each write touches one account, and a switch writes
only the pointer. `CredentialStore` (`packages/llm/src/providers/credentials.ts`)
gained `listStoredKeys`, which every host store already had; the separate
`PlatformSecrets` type that added it is gone.

### The account in use

- Adding an account, or signing in again to one, stores it and makes it the
  account in use, after the grant is checked.
- **Use** points `active` at a stored, signed-in account.
- **Sign out** revokes the session, keeps the account as signed out, and,
  when it was in use, hands the plan to the first other signed-in account.
  With none, the pointer stays, and the app turns the plan's preference off.
- **Remove** forgets a signed-out account and its client id.
- A refresh the provider rejects keeps the account as signed out and in use.
  The plan's binds then fail with "…is signed out. Sign in again." rather
  than billing another account.
- An account record that does not parse is listed as signed out, with a
  warning, so one bad file does not hide the others.

### A run keeps the account it bound

A bind (`packages/harness/src/agent/runtime/modelAccess/credentials.ts`)
reads the account in use once and pins the transport's token reads to that
account. A switch applies from the next bind: a run's turns bill one account,
and helper calls, which bind per call, follow a switch at once. The route's
cool-down key is the account, so a cooled account does not cool another.

### Plan usage follows the account

`PlanQuotas` (`packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`)
records a reply-stated quota (ChatGPT's) per plan and account, and the read
shows the account in use, or `unobserved` until a reply on it states one.

### Surfaces

The routing preference is unchanged (#15498): the account list decides only
which account pays.

| Surface                             | What it shows                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Settings view (desktop and VS Code) | `SubscriptionSection.ts`: a row per account with **In use** marked; **Use** and **Sign out** on signed-in rows, **Sign in** and **Remove** on signed-out ones; **Add account** |
| Settings wire                       | `SubscriptionAuthStatusSchema` carries `accounts` and `active`; sign-in names an account to sign in to again; `useSubscriptionAccount` and `removeSubscriptionAccount`         |
| CLI commands                        | `texra auth <plan> status` lists the accounts; `login` adds one, `login --account` signs in to one again; `use`, `logout [account]`, `remove`                                  |
| CLI TUI                             | `/login` lists **Use** for each other signed-in account; "sign out of all" signs out every account                                                                             |

## Verification

- The coordinator suite
  (`packages/llm/test/auth/ChatgptSessionCoordinator.vitest.ts`) encodes the
  failure modes this design listed before it was built: a switch moves new
  reads but not a pinned one, a rejected account stays in use rather than
  billing another, sign-out hands over, and a sign-in again that lands on
  another account stores nothing.
- `packages/llm/test/auth/ChatgptLoopbackLogin.vitest.ts` pins OpenAI's
  rule: adding an account names `dynamic_agent_client` and
  `agent_name_hint`; a sign-in again names the account's own client,
  `login_hint`, the same host id, and no `agent_name_hint`.
- `packages/desktop/tests/e2e/subscriptionAccounts.spec.ts` seeds three
  account records, checks the Models settings list them, clicks **Use**,
  and checks the pointer on disk.

## Decisions

1. **Do the API-key plans (Kimi Code, GLM coding plan) get accounts too?**
   Answered on 2026-12-14: not yet. They hold one provider key each, read
   through the env ladder in `resolveCredential`. A key plan can join later
   as another record kind.
2. **When the account in use signs out and another remains, does it take
   over?** Yes, and the sign-out message names it.
3. **Does an account the provider signed out stay listed?** Yes: deleting it
   would make the next account active without anyone choosing it. opencode
   and Orca also keep such an account listed.
4. **Is the account in use per machine or per project?** Agreed on
   2026-12-14: per machine, beside the sessions in the shared credential
   directory, so the CLI, the desktop app and VS Code agree.

## Needs your eye

- **Everyone signs in again once.** Sessions moved from `auth.chatgpt` and
  `auth.xai-grok` to per-account records, and 1.0 adds no reader for the old
  keys. The old files stay on disk, unread.

## Not proposed

- **Rotation or fallback across accounts** when one hits its limit. It
  changes who pays without a person deciding. Orca offers it as an opt-in
  setting; it would need nothing more in storage.
- **Guessing the account before OpenAI's page.** Only a sign-in the person
  aims at a listed account reuses its client; **Add account** always
  registers, since reusing on a guess is what locked people out.
- **One stored list per plan.** Lost writes between processes, described
  under Records.
- **An account per project, or a picker inside a run.**

## Prior art

Read for this note: the opencode, Dictator and tvbox-silicon fixes as
diffs, opencode's `auth switch` command and credential API, Orca's account
modules at `stablyai/orca` `main`, cc-switch's provider, Codex OAuth and
account-section modules at `farion1231/cc-switch` `main`, and OpenAI's
token-sharing pages (registration and sign-in, accounts and sessions, errors
and recovery).

- **Orca** runs vendors' own CLIs (Claude Code, Codex, Antigravity, opencode,
  Devin), so an account there is a separate login folder for that CLI
  (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`), and `activeAccountId: null` means the
  CLI's own login. Each vendor has its own account service and its own
  select and remove methods (`accounts.selectClaude`,
  `accounts.selectCodex`). What is shared is small: one `accounts.list`
  snapshot across vendors, one host sign-in flow (start, wait, submit a code,
  cancel), a user-set account order, and an adapter per vendor for automatic
  switching. An account's identity includes its workspace (Codex
  `workspaceAccountId`, Claude `organizationUuid`). An account whose sign-in
  failed stays listed with `signedOutAt` until it signs in again. On a
  switch, a chat keeps the account it launched with, and idle chats restart
  on the new one. "Switch accounts automatically" is an opt-in setting that
  moves a session to the next saved account in the user's order after a
  confirmed limit, once the current turn ends. Many more vendors (Kimi Code,
  GLM Coding Plan, DeepSeek, MiniMax, Grok, Cursor, Copilot) get a usage
  readout only, from the vendor's own login or a key, in one usage list
  sorted by the tightest limit. TeXRA owns its sign-ins, so one coordinator
  serves every sign-in plan where Orca needs a service per vendor.

- **opencode** keeps a list of credentials per integration with one active
  (`credential.list`, `credential.create`, `credential.activate`,
  `credential.remove`, a label each). `opencode auth switch` activates a
  stored credential without a new sign-in. Each ChatGPT credential carries its
  own client id in its metadata. Since #64945 a sign-in registers a new
  client unless it reconnects the active credential after a rejected refresh,
  and then it sends `login_hint` with the stored email.
- **Dictator** keeps one account. It reuses the stored client only while
  signed in or after the provider ended the session (`reauthorizesSameAccount`),
  and a sign-out clears everything, the host id included.
- **tvbox-silicon** keeps one client id after sign-out and drops it when a
  sign-in with it gets neither a code nor `access_denied`. Its comment records
  that the denial "never calls back".
- **cc-switch** (`farion1231/cc-switch`) keeps two things apart. A
  provider card per app (Claude Code, Codex, Gemini, Grok and others) is a row
  with the config it writes into that CLI, `is_current` and `sort_index`. A
  sign-in account (Codex OAuth, xAI OAuth, GitHub Copilot) lives in a manager
  per sign-in provider: all of one provider's accounts and a
  `default_account_id` in one JSON file, with one refresh lock per account.
  A card names its account through `meta.authBinding`
  (`authProvider`, `accountId`), and no `accountId` means the provider's
  default account, which is this note's active pointer. An account's local
  id is stable, and `chatgpt_account_id` names its workspace; a record
  without a workspace or ID token must sign in again. Its proxy retries a
  failed request on the next card in a failover queue, but never on a
  sign-in account's card, because that "would cross the account boundary".
  It signs in to Codex with the Codex CLI's own client id and device code,
  which [a subscription is a credential](../../proposed/feature/2026-11-17-subscriptions-as-credentials.md)
  rules out for TeXRA. It runs as one process, so one file per provider
  loses no writes there.
- **Hermes Agent** keeps credential pools per provider with a priority and
  rotates on limits (per the 2026-11-17 note, not re-read).

## Sources

- opencode: <https://github.com/anomalyco/opencode/issues/56298>,
  <https://github.com/anomalyco/opencode/pull/64945>,
  <https://github.com/anomalyco/opencode/blob/dev/packages/cli/src/commands/handlers/auth/switch.ts>,
  <https://github.com/anomalyco/opencode/blob/dev/packages/protocol/src/groups/credential.ts>.
- Dictator: <https://github.com/TelegramMessenger/Dictator/issues/217>, commit
  `18271f4`.
- tvbox-silicon: <https://github.com/jo32/tvbox-silicon/pull/3197>.
- openleo: <https://github.com/ancs21/openleo/issues/4>.
- Orca: <https://github.com/stablyai/orca/blob/main/src/shared/agent-accounts/managed-account-types.ts>,
  <https://github.com/stablyai/orca/blob/main/src/main/providers/accounts/automatic-switch-adapter.ts>,
  <https://github.com/stablyai/orca/blob/main/src/main/providers/accounts/provider-account-services.ts>,
  <https://github.com/stablyai/orca/blob/main/src/main/runtime/rpc/methods/accounts/accounts.ts>,
  <https://github.com/stablyai/orca/blob/main/docs/site/content/docs/agents/usage-tracking.mdx>.
- cc-switch: <https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/provider.rs>,
  <https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/proxy/providers/codex_oauth_auth.rs>,
  <https://github.com/farion1231/cc-switch/blob/main/src-tauri/src/proxy/provider_router.rs>.
- cc-switch's account section:
  <https://github.com/farion1231/cc-switch/blob/main/src/components/providers/forms/CodexOAuthSection.tsx>.
- OpenAI, token sharing for open-source clients:
  <https://developers.openai.com/siwc/token-sharing-open-source/sign-in>,
  <https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions>,
  <https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery>.
