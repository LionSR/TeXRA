# Responsibility audit: what the 2026-12-15 run left open

Date: 2026-12-15
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `a066842`. It took items 2 and 9 of the
[2026-12-14 note](2026-12-14-responsibility-audit-left-open.md) first, then
ran three read-only sweeps cut by boundary: llm against the harness's model
access and the app's model and account code, the harness's tools against
its runtime, `common/` and `utils/` (with the app's plugin tools), and the
three hosts' startup wiring against each other and the app's controllers
(with the trace viewer). The other open items of the 2026-12-14 note and
the notes before it are unchanged.

The landed findings share one problem: a sentence, a label or a path has an
owner, and a second site writes it again by hand with a different answer
for some input.

Landed in the PR that adds this note, one commit each:

- **A model selection reads one way on every surface.**
  `modelSelectionLabel` and the effort and mode labels sit beside
  `getModelLabel` (`packages/harness/src/shared/model/modelLabel.ts`).
  `RunView.modelLabel` used to drop the effort and mode, so a child on
  `…@high+pro` read `GPT 6.1 Sol` in the agent list and
  `GPT 6.1 Sol · High · Pro` on its proposal card. The script stage's
  not-yet-started child read the raw model id.
- **An error row carries no `rawMessage`.** Nothing has written it since
  2026-12-14. The schema field, its projection and its `ERROR_DETAIL_KEYS`
  entry are gone. An error row is read strictly, so a row an earlier build
  wrote with the field now reads as "Malformed error payload", as the
  schema's comment says such a row must; its original words are not shown.
- **An unknown or unserved model and a missing key read one way.**
  `unknownModelSentence` and `unservedModelSentence`
  (`packages/harness/src/model/computeModelOptions.ts`) are read by the
  picker row, the launch, the bind and the mid-run switch. Before, four
  sites worded an unknown model three ways, and an unserved model was named
  by its label at bind and by its raw id on its picker row. The bind names a
  provider with `providerDisplayName`, as the picker does.
- **The extension installs its log sink on both activation paths.** A
  window with no folder used to log to the console fallback at Trace
  volume.
- **`texra doctor` words the usage-logging opt-out as the first-run notice
  does** (`usageLoggingTurnOff`,
  `packages/texra/src/telemetry/telemetryNotice.ts`). It used to name
  `~/.texra/v1/global-storage/config.json` by hand, which is the wrong file
  under another storage root.
- **`glob` and the memory comments state no allowed-roots rule.**
  `resolveToolPath` has none.
- **`open_pdf` resolves its path as the file tools do.** It used to rebuild
  a run-storage location by hand, with a different answer from
  `runStorageLocationUnder` for a child run's storage. The one host that
  opens PDFs reads the absolute path, so the editor capability and the
  window call carry that path, not a `FileLocation`.

## Open

1. **"Is this plan on?" has three deciders.** The harness decides it in
   `packages/harness/src/model/modelSettings.ts` (the `on` table behind
   `route.plans`). The app decides it again in `subscriptionOn`
   (`packages/texra/src/shared/model/subscriptionAuthStatus.ts`),
   `readModelAccessStatus`
   (`packages/texra/src/controllers/modelAccess/modelAccessPreference.ts`)
   and `packages/texra/src/model/setupCredentialAccess.ts`. With the Kimi
   Code preference on and its key removed, the harness treats the plan as
   off and bills the per-token Moonshot key, while `/login` shows
   "preferred · key required". Decision first: should a key plan without
   its key fail the bind, as a session plan without its sign-in does? The
   surfaces reading the harness's decided set is safe either way.
2. **A relative path in an `agent` or program call resolves against the
   workspace**, while every file tool resolves against the run's working
   directory. `absoluteWorkspacePath`
   (`packages/harness/src/agent/runtime/delegation/inputFields.ts`) joins
   `SessionRoots.workspace`; the relative spelling is stored for the child
   and read again against the workspace in
   `packages/harness/src/agent/runtime/loop/runLoop.ts`
   (`sourceLocationUnder`). A run with a working directory that passes
   `mediaFiles: ['figs/a.png']` attaches the main checkout's copy. The fix
   resolves with `resolveToolPath` and hands the child the absolute path;
   it touches what a run config stores, so it wants its own PR.
3. **A PreToolUse hook's absolute `file_path` is computed by hand**
   (`packages/harness/src/agent/runtime/loop/hooks.ts`:
   `path.resolve(run.cwd ?? '', …)`). `resolveToolPath` follows a symlink
   out of the root and fails with no root; the hook sees the lexical path.
   Decision first: should a hook see the physical path? Claude Code shows
   the lexical one.
4. **`glob` and `grep` cover different files.** `glob` applies the
   harness's ignore files only and lists dot-entries
   (`packages/harness/src/tools/gitignore.ts`). `grep` passes the same
   files to ripgrep but leaves its defaults on
   (`packages/harness/src/tools/grep.ts`), so it skips dot-entries and
   applies nested `.gitignore` files. `.github/workflows/ci.yml` is listed
   by one and not searched by the other. Decision first: which direction
   wins.
5. **"Is this an office document" is two lists.** `OFFICE_EXTENSIONS` and
   `OFFICE_MIME_TYPES` (`packages/harness/src/utils/files/mimeUtils.ts`):
   `read_file` reads both, and the app's file tree
   (`packages/texra/src/controllers/session/workspaceFileRequest.ts`) reads
   the extensions only. `slides.pps` is a document to one and text to the
   other. The choice is which list stays.
6. **`update_config` writes a setting past `applyStateSettingUpdate`**
   (`packages/texra/src/tools/setup/ConfigTools.ts`): no open-folder guard,
   and it spells the `texra.` namespace beside `config.catalog.namespace`.
   The owner takes no `target`, so one of the two changes shape first.
7. **`executions` validates a run-relative path beside `runEntryUnder`**
   (`assertNoParentTraversal`, `packages/harness/src/tools/pathResolution.ts`,
   one caller in `packages/harness/src/tools/ExecutionsTool.ts`). The owner
   also refuses a symlinked entry. Decision first: should `executions`
   refuse one, when `listRunGeneratedFiles` lists them?
   Landed 2026-12-15: the `/files/{path}` read and its check are gone
   ([peer-parity note](2026-12-14-peer-parity-left-open.md)).
8. **The terminal says an unreachable service twice.**
   `linkCliService` (`packages/cli/src/runtime/platform/cliService.ts`)
   prefixes the link's reason, prints it and fails with the prefixed text;
   `packages/cli/src/commands/resumeRun.ts` and
   `packages/cli/src/chat/tui/runChatTui.tsx` then wrap that in
   `runsHereOnlyMessage`. Some of the link's reasons are whole sentences
   and some are fragments
   (`packages/texra/src/controllers/server/client.ts`), so the reasons want
   one form before the prefix goes. `resumeRun`, the TUI and
   `openProjectSession` also show the banner for a `none` failure, which
   the link documents as nothing to say.
9. **The extension registers `Sessions.closeAll` twice**
   (`packages/extension/src/extension.ts`), and the second site's comment,
   "registered last", is false: more scoped work is registered after it.
   The second call closes sessions before the fibers forked earlier are
   interrupted, so check the order before deleting it.
10. **The ChatGPT account's model list is checked by the picker only**
    (`packages/harness/src/model/computeModelOptions.ts`). A mid-run switch
    or a resume to a model the account does not list is accepted
    (`acceptSwitch`,
    `packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`) and
    fails later with the vendor's words. Moving the check into the route
    decision adds a network read to bind and switch.

## Checked and declined

- **Folding llm's `no-api-key` route into `unserved`**
  (`packages/llm/src/models/modelRoute.ts`). No catalog model reaches it
  today, but `isUnservedModel` would then disagree with the route for such
  a model, and the catalog test in
  `src/test-kernel/model/ComputeModelOptions.vitest.ts` reads the kind to
  catch exactly that entry.
- **The desktop diff view's own change counts** (item 7 of the 2026-12-14
  note): Compare opens pairs no approval diffed, so that diff has no
  request to read counts from.
