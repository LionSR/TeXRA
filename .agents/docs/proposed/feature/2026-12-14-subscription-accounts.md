# Several accounts per subscription, and switching between them

Date: 2026-12-14
Status: proposed

A person can hold more than one account of the same plan: a personal ChatGPT
plan and a Business or Edu workspace, or two Grok accounts. TeXRA keeps one
session per plan, so changing accounts means signing out and in again, and
for ChatGPT that sign-in can fail permanently (below). This note proposes an
account list per plan with one active account, built once in the
subscription coordinator so every sign-in plan gets it, and fixes the
ChatGPT sign-in failure on the way.

Read at `main` `493cdff5a5`. It reverses one line of
[a subscription is a credential](./2026-11-17-subscriptions-as-credentials.md):
"Several accounts per plan with rotation" was listed as not proposed because
nobody had asked. The owner asked on 2026-12-14. Rotation stays not
proposed.

## The failure that started this

Signing in to ChatGPT can stop on OpenAI's page with
`3p_login_workspace_scope_denied` ("This app is only available to members of
its workspace"). The cause is in
`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`:

- The first sign-in registers a client for the person
  (`client_id=dynamic_agent_client`) and stores the issued id under
  `auth.chatgpt.registration`. That record outlives sign-out, and every
  later sign-in authorizes as that client.
- OpenAI binds an issued client to the account and workspace that
  registered it. When the person picks another account or workspace on
  OpenAI's page, OpenAI shows the error on its own page and never calls back.
- The only code that drops the record is the subject check in
  `acceptChatgptGrant`, which runs after a code arrives. No code arrives, so
  the sign-in waits for its 10-minute timeout (`loopbackLogin.ts`), and every
  retry sends the same client id. Nothing in any host clears the record.

opencode (#56298, fixed by #64945), Dictator (#217), tvbox-silicon (#3197)
and openleo (#4) had the same failure, with the same cause.

## What gets deleted

| What                                                                                                   | Where                                   | Why it can go                                                                                       |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `auth.chatgpt.registration`, `RegistrationSchema`, `storedRegistration` and its "unreadable" error     | `chatgptProvider.ts`                    | The issued client id lives in the account's own session (`clientId`, already in the base schema)    |
| The subject check in `acceptChatgptGrant`                                                              | `chatgptProvider.ts`                    | Every sign-in registers a new client, so a grant always belongs to the account that was just chosen |
| `planDeclined` and the `prompt=consent` retry                                                          | `chatgptProvider.ts`                    | A new registration shows the consent page anyway                                                    |
| The reuse branch of `SubscriptionOAuthPolicy.registration`, and `registering` on the authorize request | `subscriptionCoordinator.ts`, `pkce.ts` | Whether a provider registers is a fact of the provider, not of an attempt                           |
| The single-session keys `auth.chatgpt` and `auth.xai-grok` as the place a session is read from         | both provider files                     | Replaced by one record per account. The old files stay on disk unread; nothing deletes user data    |

## What is added

One mechanism, in `SubscriptionOAuthCoordinator`
(`packages/llm/src/oauth/SubscriptionOAuthCoordinator.ts`), which every
sign-in plan already runs through. A new provider policy gets it without
code of its own.

### Records

Per plan, in the process credential store:

- `auth.<plan>.account.<key>`: one account's session. It holds the fields the
  session holds today, plus `signedInAt`. `key` is a short hash of the
  account's identity, so key names carry no email.
- `auth.<plan>.active`: the key of the account in use.

The policy names the identity, because only the provider knows what makes
two sign-ins the same account. ChatGPT uses the verified ID token's subject
together with the workspace account id (`chatgpt_account_id`), since one
person in two workspaces holds two plans. Grok uses the token subject.
Signing in again to an account already stored replaces its record and does
not add a second one.

One file per account, not one file holding the list. Every host shares the
credential directory (`packages/harness/src/platform/defaults/fileSecrets.ts`),
and a refresh rotates a single-use refresh token. With one shared file, a
refresh of account A in one process and a sign-in of account B in another
would each rewrite the whole list, and one would lose the other's write. If
the lost write is A's rotated token, A's session dies. With one file per
account, each write touches one account. A switch writes only the active
pointer and never rewrites a session.

### Which account is active

The active account is the account `auth.<plan>.active` names, if it is
stored. Otherwise it is the signed-in account with the latest
`signedInAt`. Otherwise there is none. Computing it this way means a pointer can never
name a missing account: sign-out deletes one record and touches nothing
else, and a pointer left dangling by another process reads correctly.

- Sign-in stores the account and points `active` at it.
- Switch points `active` at a stored account and fails if it is not stored.
- Sign-out of an account revokes its session, as today, and deletes its
  record. If it was active, the latest remaining account is active. When none
  remains, the sign-out program turns the plan's preference off, as it does
  today.
- A refresh the provider rejects keeps the account's record without its
  tokens, marked as needing sign-in. If it was active it stays active, so the
  plan's binds fail with "Sign in to a@example.com again" and the bill does
  not move to another account unasked. Signing in again or switching ends
  that state. The record is a union of two cases, signed in and needing
  sign-in, so a session without tokens cannot be read as usable.

### The coordinator's interface

`SubscriptionCoordinator` (`packages/llm/src/oauth/subscriptionCoordinator.ts`)
changes as follows:

- `getStatus()` answers the accounts (key, email, account id) and the active
  key.
- `getFreshSession(account)`, `refreshRejected(account, token)` and
  `signOut(account)` take the account key.
- `switchTo(account)` is new.
- `signInWithBrowser` and `signInWithDeviceCode` answer the key of the
  account they stored.
- The lock that serializes a refresh is per account instead of per plan.

`CredentialStore` (`packages/llm/src/providers/credentials.ts`) gains
`list(prefix)`. Every host store already lists its keys (`listStoredKeys` on
`PlatformSecrets`), so this moves a member into the port and adds no
implementation. The SDK's default store (`nodePlatform.ts`) answers an empty
list, as it does today.

### A run keeps the account it bound

A model binds its credential when a run starts, at a model switch, and when a
retry rebinds (`AgentRun.ts`, `loop/modelSwitch.ts`, `ModelInvoker.ts`). The
binding reads the active key once and the session token it hands the
transport reads that account
(`packages/harness/src/agent/runtime/modelAccess/credentials.ts`). A switch
applies from the next bind, so a turn in flight never changes accounts and a
run's own turns bill one account. The config row the bind appends records
the account key. Helper calls (titles, summaries) bind once per call
(`packages/harness/src/agent/runtime/helperModel.ts`), so they follow a
switch at once. Pinning them to the run's account would mean passing the
run's key into every helper bind, for calls that cost little.

### Plan usage follows the account

`PlanQuotas` (`packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`)
keys what it knows by plan. With several accounts the readout would show one
account's windows under another's name after a switch. It keys by plan and
account, and the usage page shows the active account's windows, or
`unobserved` until a reply on that account states them.

### Surfaces

The routing preference stays as it is. #15498 made it the one owner of
"does this plan serve its models". The account list decides only which
account pays.

| Surface                             | Change                                                                                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings view (desktop and VS Code) | `SubscriptionSection.ts` lists the plan's accounts with the active one marked: "Add account" (sign-in), "Use" on each other account, "Sign out" on each account                        |
| Settings wire                       | `SubscriptionAuthStatusSchema` carries `accounts` and `active`. Sign-out names the account. One new message switches the account                                                       |
| CLI commands                        | `texra auth <plan> status` lists the accounts. `login` adds one and makes it active. `use <email or key>` switches. `logout [<email or key>]` signs out one, the active one by default |
| CLI TUI                             | `AccountAccessForm.tsx` shows the list and switches                                                                                                                                    |
| Copy                                | A sign-out that hands the plan to another account says so: "Signed out of a@example.com. ChatGPT now uses b@example.com."                                                              |

## Order of work

1. **Fix the ChatGPT sign-in alone, first** (#15524). Every browser sign-in
   registers a new client. This deletes the registration record and the code that reads
   it (the first four rows of the table above). It stands without the
   account list, and it ends the lockout for people hitting it now. One
   regression test, written to fail first: a stored registration, then a
   sign-in whose authorize request must name `dynamic_agent_client`.
2. **The account list, end to end, in one PR.** The coordinator, the
   provider policies' identity, the port's `list`, the binding, `PlanQuotas`,
   the wire, the settings section, the CLI commands and the TUI form. The
   interface change breaks every consumer at once, so they move together. The
   issuer URLs are constants, so no E2E can sign in, and adding an issuer
   override for tests would be an option for a special case. The E2E seeds
   two account records in a temporary storage root, runs
   `texra auth chatgpt status --json`, `use` and `logout`, and diffs the
   status output after each step. The coordinator suite
   (`packages/llm/test/auth/ChatgptSessionCoordinator.vitest.ts`) gains the
   cases its failure-mode list names: two accounts refreshing at once, a
   dangling pointer, a rejected refresh of the active account, and the last
   account signing out.

## Needs your eye

- **Everyone signs in again once.** Sessions move from `auth.chatgpt` and
  `auth.xai-grok` to per-account records, and 1.0 adds no reader for the old
  keys. After the update a plan whose preference is on fails its bind with
  "Not signed in with ChatGPT. Run sign-in first." (#15498 made that loud
  instead of a silent move to the API key). The old files stay on disk.
- **Switching changes who pays from the next bind.** A run already bound
  keeps its account. This is the same rule as a model switch.

## Decisions

1. **Do the API-key plans (Kimi Code, GLM coding plan) get accounts too?**
   Answered on 2026-12-14: not yet. They hold one provider key each (`apiKey.<provider>`), read
   through the env ladder in `resolveCredential`. A list of keys touches the
   key settings, the environment fallback and every key surface, for a case
   nobody has raised. The account records are per plan, so a key plan can
   join later as another record kind without moving the sign-in plans.
2. **When the active account signs out and another remains, does the other
   take over or does the plan wait for a choice?** Recommend take over, said
   in the sign-out message. Waiting adds a state (accounts stored, none
   active) in which the preference is on and every bind fails.
3. **Does an account whose refresh was rejected stay listed as "needs
   sign-in"?** Recommend yes. With several accounts, deleting it would make
   the next account active without anyone choosing it, which moves the bill.
   opencode and Orca both keep such an account listed until it signs in
   again (Orca's `signedOutAt` and `needsSignIn`).
4. **Is the active account per machine or per project?** Agreed on
   2026-12-14: per machine, beside the sessions in the shared credential directory, so the
   CLI, the desktop app and VS Code agree. A per-project account (work
   account in one project) would put account keys in a project's settings
   file. Deferred until someone asks.

## Not proposed

- **Rotation or fallback across accounts** when one hits its limit. It
  changes who pays without a person deciding, which
  [a subscription is a credential](./2026-11-17-subscriptions-as-credentials.md)
  already rules out. Spreading use across accounts to get around a plan's
  limits may also break the provider's terms. Orca offers it as an opt-in
  setting (below). It would need the per-account records and the bind
  pinning this note adds, and nothing more in storage, so it can be
  reconsidered later without a format change.
- **Reusing a ChatGPT client for the same account.** OpenAI's guide asks a
  client to reuse a registration for the same account on the same host. A
  client cannot know which account the person will choose before OpenAI's
  page, and reusing on a guess is what locks people out. The cost of always
  registering is one more entry in ChatGPT's list of connected apps per
  sign-in. Sign-ins are rare: the first one, after a rejected refresh, and
  after a sign-out.
- **One stored list per plan.** Lost writes between processes, described
  under Records.
- **An account picker inside a run.** The account is a machine setting, like
  the sign-in.

## Prior art

Read for this note: the opencode, Dictator and tvbox-silicon fixes as
diffs, opencode's `auth switch` command and credential API, Orca's account
modules at `stablyai/orca` `main`, cc-switch's provider and Codex OAuth
modules at `farion1231/cc-switch` `main`, and OpenAI's profiles-and-sessions
page.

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
  which [a subscription is a credential](./2026-11-17-subscriptions-as-credentials.md)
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
- OpenAI, profiles and sessions for open-source clients:
  <https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions>.
