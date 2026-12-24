# A subscription is a credential, not a switch

Date: 2026-11-17, shortened 2026-12-22
Status: proposed

A person who pays for a plan should sign in and work, with no key and no
setting to find. Someone with several plans should be able to put all of them on
one task. Rulings are in the
[rulings ledger](../../implemented/architecture/2026-08-01-architecture-rulings-ledger.md),
"Subscriptions". The first version, with the comparison to other agents and its
sources, is at
`e7d8900a:.agents/docs/proposed/feature/2026-11-17-subscriptions-as-credentials.md`.

## Open on `main` at 2026-12-22

1. **Delete the preference.** `preferSubscription` for ChatGPT and Grok
   (`packages/harness/src/shared/state/stateSettings.ts`) is written by sign-in
   and sign-out, so it restates two facts the code holds: a session exists, and
   the model is eligible. A person who wants the key to pay still needs a way to
   say so ("Use an API key instead"): decide its home first.
2. **One plan table.** Sign-in plans are described in
   `packages/texra/src/controllers/modelAccess/subscriptionProviders.ts` and key
   plans in `packages/texra/src/shared/model/codingPlans.ts`, beside
   `PLAN_ROUTES` in `packages/llm/src/errors.ts`.
3. **The helper model follows the plan.** With only a plan, titles and summaries
   run on the task's own model (`packages/harness/src/agent/runtime/helperModel.ts`).
   Use the cheapest model the plan serves.
4. **The setup probe knows one plan**, ChatGPT
   (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`).

Not checked again: signing in to ChatGPT without a local browser, transcription
on a plan, and a secret store for programs that embed the harness.
