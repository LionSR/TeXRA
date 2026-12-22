# Add a model provider or a subscription plan

What a new provider or plan touches, in order. The compiler stops at every step
except the ones marked as not enforced. Shortened paths are under
`packages/harness/src/` unless a step names a package.

## A provider

A new provider is data, not a handler class; the `helperModel` path binds through the same route. Routes and API-key credentials in `packages/harness/src/agent/runtime/modelAccess/` are generic over `ApiKeyProviderId`, so a key provider adds nothing there. The places it touches, all but the first compile-enforced:

1. An llm-zoo release with the `ModelProvider` value and its models (capabilities and prices live there; `turnCost` reads them), then the exact `llm-zoo` pin in `packages/llm/package.json`. Not enforced.
2. Its `MANIFEST` entry in `packages/llm/src/providers/providerPlugins.ts` (its `AssertNever` gate): its protocol (`turnProtocol`, which `BACKEND_PROTOCOLS` lists), its default endpoint and its key shapes (`keyPatterns`, which log redaction and the CLI's credential check read).
3. Its row in `RESPONSES_ROUTES` (`packages/llm/src/api/responsesConfiguration.ts`), where its quirks go; a provider on a new protocol is a `CONFIGURE` case in `api/configuration.ts` instead.
4. The stored provider list `MODEL_PROVIDERS` (`shared/schemas/runInput.ts`), which `ModelBackendSchema` (same file, checked in `routeDecision.ts`) and `model/reasoningLevel.ts` both read. A run's `binding.backend` is stored as a string and read as written, so removing a provider from the list bumps no row version: a run bound to it stays readable, and its next bind is refused by name (`decideRoute`).
5. A regional provider's region toggle in `shared/state/providerSettings.ts` (gated in `model/modelSettings.ts`; every backend's endpoint row there is built from `BACKEND_PROTOCOLS`, and placed with the others in `packages/texra/src/shared/settings/settingSurfaces.ts`); the region toggle's placement there (`HARNESS_ROW_SURFACES` is total over the harness's rows).
6. The app's key page (`KEY_PAGES`, `packages/texra/src/shared/model/keyPages.ts`) and setup probe model (`SETUP_MODEL_BY_PROVIDER`, `packages/texra/src/model/setupModelDefaults.ts`); the Models tab's source order is `API_KEY_PROVIDER_IDS` itself.

A quirk outside the request (the MiniMax reasoning rule in `controlsOf`, `packages/llm/src/models/reasoningChoice.ts`) is not enforced.

## A subscription plan

A subscription plan is a `PLAN_ROUTES` row in `packages/llm/src/errors.ts`. Once it is added, the compiler stops at each place that decides something per plan: when it serves a model and what config it runs with (`PLAN_DECISIONS`, `routeConfig`, `packages/llm/src/models/modelRoute.ts`), how its limit reply reads (`PLAN_LIMITS`, `packages/llm/src/api/verdict.ts`), how its quota is learned (`PLAN_QUOTA_SOURCES`, `packages/llm/src/providers/planUsage.ts`: an endpoint asked with its key, its replies' headers, or nothing, and an endpoint plan's request), its Responses request (`packages/llm/src/api/responsesConfiguration.ts`), its switch (`on` in `packages/harness/src/model/modelSettings.ts`), and the app's plan name and usage badge (`packages/texra/src/ui/copy/modelAccess.ts`); the stored route lists (`PlanRouteSchema` and `BillingRouteSchema`, beside the table) are its keys. A `session` plan also needs its account (`SubscriptionAccounts`, `packages/llm/src/oauth/subscriptionAccounts.ts`), its credential (`subscriptionCredential`, `modelAccess/credentials.ts`) and its sign-in id (`SUBSCRIPTION_ROUTES`, `packages/harness/src/shared/model/subscriptionAuth.ts`, checked total over the session plans), which the settings sections and the CLI read. A `key` plan also needs its coding-plan catalog row (`packages/texra/src/shared/model/codingPlans.ts`, keyed by route); its usage record is keyed by `PlanRouteSchema` (`packages/texra/src/shared/model/subscriptionUsage.ts`). Not enforced: the model eligibility the plan reads from llm-zoo, the setup probe and the hosts' sign-in commands (ChatGPT only). Whether llm also owns the sign-in id is an open decision (`LLM-plan-routes-sign-in-id` in `.agents/docs/refuted-candidates.json`; the design, d54e7c5:.agents/docs/proposed/architecture/2026-11-19-a-subscription-plan-is-one-row.md).
