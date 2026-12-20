# The app outside the UI: open items

Date: 2026-12-19
Status: proposed

Origin: the scheduled sweep of `packages/texra/src` outside `ui/` on
2026-12-19. Three read-only scans covered the controllers and hosts, the
tools, and the app's other directories. The item below changes what a machine
finds; the other findings landed or were refused
(`.agents/docs/refuted-candidates.json`).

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
   at the cost of a machine that has the scripts but no `kpsewhich`. Such a
   machine is not supported: TeX Live and MiKTeX both ship `kpsewhich`
   beside the scripts, so drop the globs.
