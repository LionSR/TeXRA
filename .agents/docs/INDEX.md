# Index: one authoritative note per topic

Read the owner first. Everything else on a topic is background. When the design changes, change
the owning note rather than adding a parallel one. Questions already settled
live in the
[architecture rulings ledger](./implemented/architecture/2026-08-01-architecture-rulings-ledger.md)
and are not re-litigated; a proposal that contradicts a ruling cites the
ruling and argues against it explicitly.

| Topic                                                                   | Authoritative note                                                                                                                   |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Settled questions, all topics                                           | [architecture rulings ledger](./implemented/architecture/2026-08-01-architecture-rulings-ledger.md)                                  |
| Core concepts, owners and Effect layering                               | [core concepts](./implemented/architecture/2026-09-26-core-concepts.md)                                                              |
| Harness 1.0 release requirements                                        | [Harness 1.0 发布 PRD](./proposed/architecture/2026-10-28-harness-1-release-prd.md)                                                  |
| The harness as a general package                                        | [harness general-package design](./proposed/architecture/2026-10-21-harness-general-package-design.md)                               |
| The harness against pi-durable and dsh                                  | [harness design by Ousterhout's criteria](./implemented/architecture/2026-10-30-harness-design-against-pi-durable-and-deepseek.md)   |
| The harness against the peers, round 2: what is still ad hoc            | [harness against the peers, round 2](./implemented/architecture/2026-11-10-harness-against-pi-durable-and-deepseek-round-2.md)       |
| The harness against the peers, round 3: durable waits and run input     | [harness against the peers, round 3](./proposed/architecture/2026-11-11-harness-against-pi-durable-and-deepseek-round-3.md)          |
| The tool layer: catalogs, the step pin, the tool contracts              | [tool layer: one catalog, one step pin, one tool contract](./implemented/architecture/2026-11-01-tool-layer-one-catalog-one-step.md) |
| The harness / app / llm package split                                   | [harness package split](./implemented/architecture/2026-10-02-harness-package-split.md)                                              |
| Durable runs: replay, fork, compaction                                  | [durable harness](./implemented/architecture/2026-10-02-durable-harness.md)                                                          |
| The session store and the durable protocol, as built                    | [the durable protocol](../../packages/harness/docs/spec.md)                                                                          |
| Storage format: the 1.0 decisions and their reasons                     | [storage v1 design](./implemented/architecture/2026-09-28-storage-v1-design.md)                                                      |
| Plugins and their contributions                                         | [plugin architecture](./implemented/architecture/2026-09-24-plugin-architecture.md)                                                  |
| Programs in plugins; the agent catalog, teams and skills they replace   | [programs, not agents](./proposed/architecture/2026-11-06-programs-not-agents.md)                                                    |
| Code plugins and hooks                                                  | [code plugins and hooks](./implemented/architecture/2026-09-28-code-plugins-hooks-v1.md)                                             |
| Code as tool (`script`, `agent()`)                                      | [codemode everywhere](./implemented/architecture/2026-10-01-codemode-everywhere.md)                                                  |
| What a running agent controls about itself, and what stays the kernel's | [the script is how an agent runs itself](./proposed/architecture/2026-11-19-the-script-is-how-an-agent-runs-itself.md)               |
| The run model: one run, one run history                                 | [one run model](./implemented/architecture/2026-09-10-one-run-model.md)                                                              |
| Run state the hosts render                                              | [one fold, three renderers](./implemented/architecture/2026-09-03-prd-one-fold-three-renderers.md)                                   |
| Non-run current-value state                                             | [current-value SQLite rows](./implemented/architecture/2026-09-22-current-value-state-decision.md)                                   |
| Errors, failure ownership, event channels                               | [error pipeline and ownership](./implemented/architecture/2026-06-10-error-pipeline-and-ownership.md)                                |
| Liveness and single ownership of a run                                  | [single owner liveness and one fold](./implemented/architecture/2026-09-20-single-owner-liveness-and-one-fold.md)                    |
| One fact, one representation: stop, resume and neighbours               | [one fact, one representation](./proposed/architecture/2026-11-03-one-fact-one-representation.md)                                    |
| Root designs behind the red flags, Effect-native targets                | [root designs, Effect-native](./proposed/architecture/2026-11-05-root-designs-effect-native.md)                                      |
| Concurrency: locks, queues, lifetimes and waits                         | [nothing held across a wait](./proposed/architecture/2026-11-14-nothing-held-across-a-wait.md)                                       |
| Red flags outside the harness core; the order of what remains           | [red flags round 2 and the order](./proposed/architecture/2026-11-07-red-flags-round-2-and-order.md)                                 |
| The red flags left, ordered by unknown unknowns first; round-3 packages | [red flags round 3, the plan](./proposed/architecture/2026-11-07-red-flags-round-3-plan.md)                                          |
| Run-to-run messaging, subagent reports                                  | [session messaging](./implemented/architecture/2026-09-25-session-messaging.md)                                                      |
| Child-run concurrency                                                   | [child run concurrency budget](./implemented/architecture/2026-08-15-child-run-concurrency-budget.md)                                |
| Subscriptions: a plan is a credential                                   | [a subscription is a credential](./proposed/feature/2026-11-17-subscriptions-as-credentials.md)                                      |
| Subscriptions: several accounts per plan, switching                     | [several accounts per subscription](./proposed/feature/2026-12-14-subscription-accounts.md)                                          |
| Claude plan as a model route (gated)                                    | [Claude Agent model route](./proposed/feature/2026-10-31-claude-agent-model-route.md)                                                |
| GitHub Copilot (removed; options parked)                                | [Copilot possibilities](./proposed/feature/2026-10-26-copilot-possibilities.md)                                                      |
| `packages/llm`                                                          | [`packages/llm/README.md`](../../packages/llm/README.md)                                                                             |
| Observability and the trace plane                                       | [observability plane](./implemented/architecture/2026-09-09-observability-plane.md)                                                  |
| Processing options: decide, don't ask                                   | [fewer processing options](./proposed/simplification/2026-11-03-fewer-processing-options.md)                                         |
| Storage, errors and stop paths: one vocabulary per fact                 | [storage, errors and stop paths](./proposed/simplification/2026-11-03-storage-errors-and-stop-paths.md)                              |
| Dual systems and Promise/Effect seams                                   | [effect round trips and dual systems](./implemented/simplification/2026-09-17-effect-round-trips-and-dual-systems.md)                |
| Which Effect facility replaces what                                     | [effect facility adoption](./implemented/simplification/2026-09-20-effect-facility-adoption.md)                                      |
| Test estate, tiers and the registry                                     | [shared module registry](./implemented/testing/2026-09-10-shared-module-registry.md)                                                 |
| GUI nouns, one home per action, cuts                                    | [GUI code as tool](./implemented/feature/2026-10-02-gui-code-as-tool.md)                                                             |
| Desktop and extension UX: open work                                     | [UX principles and work order](./proposed/feature/2026-09-26-desktop-and-extension-ux-roadmap.md)                                    |
| What the repo owes an autonomous agent                                  | [agent-refactorability gates](./implemented/process/2026-09-20-agent-refactorability-gates.md)                                       |
| Runtime performance budgets                                             | [runtime performance measurement record](./proposed/process/2026-09-21-runtime-performance-measurement-record.md)                    |
| Open proposals: what is left, who decides, the order                    | [open proposals: triage and order](./proposed/process/2026-11-17-open-proposals-triage-and-order.md)                                 |

A topic missing from this table has no owner yet: the tree and `git log` are
the index for everything else, as they always were. Adding a row is how a note
claims ownership, so add one in the same PR that makes a note authoritative,
and move the row when the owner moves.
