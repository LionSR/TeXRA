# Decisions waiting on the owner

- `2026-12-03-sdk-surface-left-open.md`: `SubscriptionAccountStatus` restates `email?` and `accountId?` of `SubscriptionSession` (`packages/llm/src/oauth/subscriptionCoordinator.ts`); picking them from the session type changes the `@texra-ai/llm/node` sign-in surface. Decision: take the pick on the subscription surface, or leave the restatement.
