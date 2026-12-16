# An agent's own programs and third-party tools: open items

Date: 2026-11-20
Status: proposed
Origin: a review on 2026-11-20 of the change that added child-run limits,
the `wake` tool, an agent's own programs, native plugins loaded while
running and the `resources` tool. The spend cap has since moved onto the
run, and wakes no longer outlive their process's turn. This note keeps what
is still open; the review's text is in git history.

## Open

1. **An agent's own programs are joined into the step by hand, on every
   step.** `packages/harness/src/agent/runtime/loop/step.ts` reads them
   (`readOwnPrograms`, `packages/harness/src/agent/memory/ownPrograms.ts`),
   merges their sources into the step's importable modules and their
   descriptions into its program list, cuts the listing at
   `OWN_PROGRAMS_LISTED`, and guards the read by the run's origin and by
   whether the step offers `script` or `program`. Own programs are a source
   shaped like a plugin (modules, programs, warnings) that reaches the step
   by its own path instead of through the table the step pins, the way a
   native plugin's programs do (`withNatives`,
   `packages/harness/src/tools/toolTable.ts`). The read also runs before
   every request and every wait: it lists the directory and, for each file,
   reads it and parses its header and declarations. The plugin digest
   already caches a file's hash by inode, size and modification time
   (`packages/harness/src/common/plugins/pluginDigest.ts`); the same key
   would make an unchanged directory cost one listing.
   The shape that removes both: a per-project source that joins the pinned
   table, so the step's merge goes and "read a source only for the tools the
   step offers" is the table's rule. It changes what the plugin table is
   keyed by (a table is per process, own programs are per project), so it
   needs its own design pass. Caching the read first would be redone by it.

## Checked and left

- **The gate on a third party's tool as a mark on the tool.**
  `packages/harness/src/tools/thirdPartyTool.ts` owns the approval command
  and the deadline, and the MCP loader and the native loader each wrap
  their tools with it. A mark read by the loop's one guard would make the
  gate the default for a third loader; there are two, both correct, and no
  third in sight.
- **A child's `timeoutMs` recorded on the run, as its spend cap is.** It is
  how long a call waits, on the waiting call's clock (`withinTime`,
  `packages/harness/src/agent/runtime/delegation/agentChild.ts`); on the run
  it would need a meaning across a resume that nobody has asked for.
