# The app outside the UI: open items

Date: 2026-12-19
Status: proposed

Origin: the scheduled sweep of `packages/texra/src` outside `ui/` on
2026-12-19. Three read-only scans covered the controllers and hosts, the
tools, and the app's other directories. The pull requests that carry this
sweep land the items that keep behaviour; the one below changes what a
machine finds.

## Open

1. **A TeX Live script is found two ways.** `texScriptRoots` in
   `packages/texra/src/platform/defaults/commandDirs.ts` globs
   `<texmf-dist>/scripts/<tool>` for each of `TEX_LIVE_SCRIPTS` across the
   TeX roots it knows (up to about thirty synchronous globs) and puts those
   directories on `CommandDirs`, which is also every child's `PATH`.
   `findCommand` in `packages/texra/src/utils/system/binaryResolver.ts`
   already asks `kpsewhich -format=texmfscripts <tool>.pl`, which searches
   every TEXMF tree, and caches the answer. The script directories only
   serve the resolver's `<tool>.pl` candidate: the files are Perl scripts,
   so nothing finds them on `PATH` by bare name. Dropping the globs leaves
   the lookup to `kpsewhich` and takes the directories off child `PATH`s,
   at the cost of a machine that has the scripts but no `kpsewhich`.
   Decision first: is such a machine supported?

## Checked and left

- One "capability unavailable" helper for the eight tools that check their
  host capability: it saves about four lines and would flatten the
  Coordinator's own guidance text.
- `setupCredentialReport` in
  `packages/texra/src/tools/setup/ProbeEnvironmentTool.ts` is exported for
  its suite alone; it is a test hook, like `FoundTools`.
- Removing `Object.freeze` from the program tables: they are exported on
  their own and only frozen by `definePlugin` once it runs.
