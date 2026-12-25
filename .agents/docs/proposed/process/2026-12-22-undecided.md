# Undecided items kept from deleted notes

Date: 2026-12-22
Status: proposed

Each waited on the owner, or had no owner, when the note that recorded it was
deleted. Read the row at the commit before acting.

| Item                                                                                                                                                                                                                                                                                                                                                                                                    | State on 2026-12-22                                                          | Full text at `e7d8900a:.agents/docs/`                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Which tree the 0.40 server functions are deployed from; they exist in two copies on two branches (W7)                                                                                                                                                                                                                                                                                                   | Open. `supabase/README.md` calls the copy here canonical and names no branch | `evidence/2026-11-07-design-red-flags-lenses/catalogue.md`             |
| `bindSessionView` as a component context instead of a module global                                                                                                                                                                                                                                                                                                                                     | Open: still a module global in `packages/cli`                                | same, L2-5.1                                                           |
| One orchestrator over several projects                                                                                                                                                                                                                                                                                                                                                                  | Parked by the owner. Bot now covers part of it                               | `proposed/feature/2026-09-26-orchestrator-over-projects.md`            |
| When the desktop stops copying the page state previews up to 1.0.0-preview.12 saved under `file://` (drafts, theme, layout): `packages/desktop/src/main/carryPageState.ts`, an earlier build's reader that 1.0 forbids, whose removal loses those drafts                                                                                                                                                | Open: waits on the owner                                                     | `packages/desktop/tests/e2e/stateStoreStartup.spec.ts` checks the copy |
| Whether two processes writing one `config.json` at the same moment may lose one key's write: within a process `withFileWriteLane` serializes each write and the rename keeps the file whole, but across the desktop app, the service, the CLI and VS Code only a lock (for example a `<file>.lock` directory) would, which needs a rule for a crashed holder, a wait limit and a lock file in `.texra/` | Open: needs the owner's choice                                               | `packages/harness/src/platform/defaults/jsonStore.ts`                  |

Checked against the code on 2026-12-22 and closed:

- **Sign-up when a GitHub account's age is unknown (W9):** allowed, with a warning
  (`supabase/functions/before-user-created/index.ts`). Reopen it if that is wrong.
- **Reworded prompt sections (I-C5):** an update quotes the line the earlier section
  opened with and says it is replaced.
- **How a plugin reaches its host (H9) and the catalog follower (M9):** plugins take
  their host as arguments, and the follower is gone.
- **Switching a tool on or off from the command line:**
  `texra plugin enable|disable texra:<id>`.
- **A script-only comparison that starts agents:** there is no other mode left to
  compare with.
- **Gone with their code:** the inline review allowlist (S9), the `outputFiles` rule
  (I-C1), calling tools one at a time (I-C4), the plan tool (M4), the full TUI
  validator in CI (RT-8). The naming rows (NM1, NM9, NM10) are covered by `AGENTS.md`
  "Plain names and comments".
