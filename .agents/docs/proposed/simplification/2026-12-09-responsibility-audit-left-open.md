# Responsibility audit: what the 2026-12-09 run left open

Date: 2026-12-09
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `3e89e2a`. The open items of
`2026-12-08-responsibility-audit-left-open.md` (on the unmerged branch of
#15425) mostly wait on a product or security call, so this run searched
the packages for small process facts decided beside the module that owns
them.

The problem the landed findings share: a fact about the process (which
shell runs a command, whether this is Windows, whether a flag is on, how a
count reads) has an owner in the harness, and other sites decide it again,
sometimes with a different answer.

Landed in the PR that adds this note, one commit each:

- **Which shell.** The system prompt's `Shell:` line named the person's
  `$SHELL` (`ComSpec` on Windows), but a string command runs through Node's
  `shell: true`, which is `/bin/sh` on POSIX: a zsh user's model was told
  zsh while its commands ran in sh. The setup probe
  (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`) and the desktop
  terminal (`packages/desktop/src/main/desktopPtyHost.ts`) each had their
  own order and fallbacks. Now `commandShell`
  (`packages/harness/src/utils/system/execUtils.ts`) is the shell a model
  writes for, and `userShell`
  (`packages/harness/src/utils/system/envFlags.ts`) is the person's own,
  with the passwd entry as the POSIX fallback.
- **Windows** is read from `IS_WINDOWS` at the three sites that asked
  `process.platform` themselves.
- **A counted noun** goes through `formatResultCount` at fifteen sites that
  wrote the plural, so a count of one no longer reads "1 lines".
- **The CLI's validation switches** read `envFlag`.

## Open

1. **`TEXRA_DESKTOP_HEADLESS`** (`packages/desktop/src/main/desktopPresentation.ts`)
   is read synchronously at module load and accepts only `1`. `envFlag` is
   an Effect, and its value rule (`isEnvFlagValueOn`) is file-local; moving
   the read needs the rule exported in a synchronous form, or the constant
   turned into a value the desktop's runtime serves.
2. **One spelling of "this text was cut"** is decided: a text a model or a
   log reads carries `elidedNote`'s `[... N characters elided ...]`
   (`packages/harness/src/utils/text/appendTail.ts`, with `headExcerpt`
   for a head-only cut), and a one-line preview a person reads ends with
   `truncateWithEllipsis`'s `…`. The history store, the executions query
   page, the conversation page, the background delivery and the CLI's
   history preview and approval lines follow it. Left: the log sink's
   annotation cap (`packages/harness/src/logger/logSink.ts`,
   `… [truncated]`), which the layer order keeps from importing the text
   helpers; it wants the note moved below the logger, or the cap moved
   above it. The subagent follow-up
   (`packages/harness/src/shared/subagentFollowup.ts`) cuts a child's
   response by lines and ends with `... N more lines; open the subagent
   transcript for the full response`, which also says where the rest is;
   it moves only with a decision on whether a line count or a character
   count is the unit there. The retry panel is in the app's UI kit, outside
   that sweep.
3. **Hashed ids outside `truncatedHexId`**: the service protocol's digest
   (`packages/texra/src/controllers/server/protocol.ts`, `digest12`) and the
   service paths' tag (`packages/texra/src/controllers/server/discovery.ts`)
   slice their own sha256. `truncatedHexId` is not on a public entry, and
   one more export for two app sites was not worth it on its own.
4. Items 1 to 9 of the 2026-12-08 note are unchanged.
