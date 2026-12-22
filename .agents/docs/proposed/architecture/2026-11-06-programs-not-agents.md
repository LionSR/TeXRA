---
created: 2026-11-06
status: proposed
---

# Programs, not agents: what is left

The plan landed: programs live in plugins (`Plugin.programs`), started by
name through the `program` tool and `texra run <program>`; agent files,
the agent catalog, teams, customize and TeXRA's own skills are gone; a
chat run's config carries its own `system` and `tools`; there is one
entry agent (`packages/texra/src/agent/entryAgent.ts`); installed plugins
carry `programs/<name>.js` and the agent writes its own as `own:<name>`;
code mode is the only mode. The full plan, its decisions and its revision
history are at
`83e3e1e:.agents/docs/proposed/architecture/2026-11-06-programs-not-agents.md`.
Its open questions went to `394e9068:.agents/docs/proposed/simplification/owner-decisions.md`, and
what it left with reasons is in `.agents/docs/refuted-candidates.json`
(the `PROGRAMS-*` entries).

## Open

- **No headless way to switch a tool on or off.** Only the settings view
  writes the switches (`setToolEnabled`,
  `packages/harness/src/shared/state/disabledTools.ts`, through
  `packages/texra/src/controllers/settingsView/settingsToolCommands.ts`);
  the CLI has no command for it, so a terminal-only user cannot turn off a
  tool an installed program lists. Left for the terminal work: it is a CLI
  command, not a simplification.
