# Undecided items kept from deleted notes

Date: 2026-12-22
Status: proposed

Each waited on the owner, or had no owner, when the note that recorded it was
deleted. Read the row at the commit before acting. "Unchecked" means nobody has
confirmed it on `main` since.

| Item                                                                                                                 | State on 2026-12-22                                           | Full text at `e7d8900a:.agents/docs/`                        |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| Which tree the 0.40 server functions are deployed from; they exist in two copies on two branches (W7)                | Unchecked                                                     | `evidence/2026-11-07-design-red-flags-lenses/catalogue.md`   |
| Edge functions: what to do when a GitHub account's age is unknown at sign-up (W9)                                    | Unchecked                                                     | same                                                         |
| A context update names sections by internal key, and leaves a reworded section's old text in the conversation (I-C5) | Unchecked                                                     | same                                                         |
| A plugin reaches its host six ways (H9); the catalog follower's three subscriptions (M9). Both were held with #14773 | Unchecked                                                     | same                                                         |
| One form for where a service's layer lives                                                                           | Open: both `fooLayer` constants and `static layer` are in use | same, L2-8.2                                                 |
| `bindSessionView` as a component context instead of a module global                                                  | Open: still a module global in `packages/cli`                 | same, L2-5.1                                                 |
| No command to switch a tool on or off; only the settings view can                                                    | Open: no caller of `setToolEnabled` in `packages/cli`         | `proposed/architecture/2026-11-06-programs-not-agents.md`    |
| A script-only journey that starts agents, to complete the measurement                                                | Unchecked                                                     | `implemented/architecture/2026-10-01-codemode-everywhere.md` |
| One orchestrator over several projects                                                                               | Parked by the owner. Bot now covers part of it                | `proposed/feature/2026-09-26-orchestrator-over-projects.md`  |

Dropped because the code they were about is gone: the inline review allowlist
(S9), the `outputFiles` rule (I-C1), telling OpenAI models to call tools one at
a time (I-C4), the plan tool (M4), and running the full TUI validator in CI
(RT-8). The naming rows (NM1, NM9, NM10) are covered by `AGENTS.md` "Plain names
and comments".
