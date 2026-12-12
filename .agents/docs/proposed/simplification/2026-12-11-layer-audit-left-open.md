# Logic in the wrong layer: what the 2026-12-11 audit left open

Date: 2026-12-11
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`cb292f5`. It took item 5 of the
[2026-12-10 note](2026-12-10-layer-audit-left-open.md), then swept three
lenses: a host's non-rendering code restating an app or harness rule, the
trace viewer and the desktop renderer beside the kit and the session view,
and app vocabulary in the harness or generic infrastructure in the app.
Each candidate was checked against `.agents/docs/refuted-candidates.json`
and the earlier notes.

The PR that adds this note lands four findings in three commits. Their
theme: a host listed or worded something from the layer below the app,
past the app owner that already decides it.

- **A provider key row carries its key page.** `providerKeyRows`
  (`packages/texra/src/controllers/settingsView/providerKeyActions.ts`)
  answers each provider's key page on the platform its region toggle picks,
  beside its name there. The settings view opens the row's page, so its
  `openProviderKeyUrl` command, which asked the host for a fact the row's
  builder had just read, is gone. `getProviderKeyUrl` takes a key provider
  and always answers (`KEY_PAGES` is total), so the extension's key prompt
  drops its no-page case, and the terminal's coding-plan warning names the
  provider with `getProviderDisplayName`. The terminal's key forms are
  #15456's, open the same morning; see item 1.
- **The skills-off notice names the stored key** (`texra.skills.enabled`),
  as the config file and `texra config show` spell it.
- **`texra auth <provider> status` prints `subscriptionAuthStatus`**, so
  its JSON carries `preferSubscription` as `login` and `logout` do.
- **The enable/disable model catalog is the app's.** `enableableModelRows`
  (`packages/texra/src/controllers/settingsView/modelSelection.ts`) reads
  the selection once; the Models tab joins availability onto its rows, and
  `texra models enabled` and `/models` order them. `/models` marks the one
  enabled model and no longer sends the write the harness refuses.

## Open

1. **After #15456: the terminal's key rows restate `providerKeyRows`.**
   #15456 gives the terminal's key forms a `loadProviderKeyChoices` that
   adds each row's key page with `getProviderKeyUrl`, and a fallback on
   `providerKeyUrl`'s default region. With both PRs merged the rows carry
   the page already: `loadProviderKeyChoices` becomes `providerKeyRows`,
   and `providerKeyUrl` with its default-region parameter
   (`packages/texra/src/model/providerPresentation.ts`) loses its last
   caller once the fallback names no page. `/login status`
   (`packages/cli/src/chat/tui/apiStatus.ts`, edited by #15455) can read
   the same rows for its "Other API keys" names.
   Landed 2026-12-12: both key forms load `providerKeyRows`, and
   `loadProviderKeyChoices` is gone. The in-flight fallback still names
   the default region's page through `providerKeyUrl`, so nothing shown
   changes; dropping that page, and `/login status` reading the rows'
   regional names, each change what the terminal says.
2. **The trace viewer names the page by the run's identity, the tab by its
   title.** `traceDisplayName` (`packages/trace-viewer/src/traceFrames.ts`)
   reads `runIdentityName`; the run tab paints `run.title`, which a
   `run.description` row replaces
   (`packages/harness/src/shared/session/sessionViewUpdate.ts`). The page
   title and the shell header therefore differ from the tab for a described
   run. The title rule needs the run's record (a model's description under
   a person's changes nothing), so the fix is the page reading the mounted
   shell's session view, not a second reading of the rows. The comment that
   claimed the two agree is corrected in this PR.
3. **The trace's existence answer leaves out the subscriptions.**
   `traceFrame` checks the aggregates the listing references; `readReplay`
   (`packages/harness/src/controllers/session/sessionInputsLayer.ts`) also
   checks each subscribed id. Same result while the shell subscribes only
   to the trace's own run. A shared `existenceChecks(listing,
   subscriptions)` would hold the rule once.
4. **`texra history` restates the view's title fallback**
   (`packages/cli/src/runtime/history.ts`:
   `entry.description || entry.record.label`, where the view falls back to
   `runIdentityName`). It runs only for a listed run the view holds nothing
   of; decide whether that case exists before giving it an owner.
5. **`MEMORY_FILE_TOOLS` hand-types five built-in tool names**
   (`packages/harness/src/agent/memory/memoryLayout.ts`) that the
   compile-time guard in `packages/harness/src/tools/builtinPlugins.ts`
   does not cover: a renamed file tool would switch memory off silently.
   Landed 2026-12-12: the list is a literal tuple, and the guard beside
   the display-name one checks each entry against the built-in file
   tools' names.
6. **The executions display parses the executions tool's paths itself**
   (`packages/harness/src/shared/tools/executionsDisplay.ts`: the
   `executions` root and the `current` alias, beside `EXECUTION_ROUTES` in
   `packages/harness/src/tools/ExecutionsTool.ts`).
   Landed 2026-12-12: `EXECUTIONS_ROOT` and `EXECUTIONS_CURRENT_RUN` beside
   `EXECUTIONS_DEFAULT_ACTION` (`packages/harness/src/shared/toolUse.ts`).
   The display reads both, the tool resolves and describes the alias by
   the constant, and a route's `path` is an `ExecutionsPath`, so a row
   outside the root does not compile.
7. **The desktop renderer assigns a session to `<progress-app>` itself**
   (`packages/desktop/src/renderer/main.ts`, `rerenderShell`) beside the
   kit's `assign` (`packages/texra/src/ui/progress/progressWebview.ts`); a
   fourth input would change both.
   Landed 2026-12-12: `ProgressApp.showSession` takes a session, or none,
   and both roots call it.
8. Items 1 to 4 of the 2026-12-10 note stand.

## Checked and left

- **The login-shell environment read picks the passwd entry's shell**
  (`packages/texra/src/platform/defaults/loginShellEnvironment.ts`), not
  `userShell`'s `SHELL` first. It is the account's login shell on purpose:
  the service and a Dock-started window must read the same environment
  however each was started.
- **`fetchJsonStringField`** (`packages/texra/src/utils/system/updateCheck.ts`)
  beside the harness's `withRequestTimeout`: item 3 of the 2026-12-05
  responsibility note proposes dropping that export, so the two are one
  decision.
- **App vocabulary in the harness or llm**: none found beyond the two
  persisted cache-prefix names the 2026-11-25 note records.
- The device-code text, the sign-in line's wording per host and the
  doctor's literal config path are earlier notes' items.
