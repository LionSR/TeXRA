# Responsibility audit: what the 2026-12-08 run left open

Date: 2026-12-08
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `0f17674`. The open items of
`2026-12-07-responsibility-audit-left-open.md` all wait on a product or
security call, so this run made two new read-only comparisons: llm, the
LaTeX code, the app's tools, the trace viewer and the extension against
each other, and the harness's `common/`, `utils/`, `platform/` and
controllers against the hosts.

The problem the landed findings share: a fact has an owner, and other
sites decide it again beside the owner, so the same input gets different
answers depending on which path it takes.

Landed in the PR that adds this note, one commit each:

- **Which media a model is sent** is `mediaRoute`
  (`packages/harness/src/agent/runtime/run/mediaInput.ts`). Before, a
  file read by path (`partsForFile`) and stored bytes (`storedMediaPart`)
  each had their own rule, and the PDF raster fallback lived only in
  `packages/harness/src/agent/runtime/FollowUps.ts`. On a vision model
  without native PDF support, a PDF attached to a message was sent as
  page images, while the same PDF attached to a tool result was dropped.
  `storedMediaParts` now serves follow-ups and tool results, and both
  word a refusal the same way.
- **The home directory** is read once, by `readHomeDirectory`, with
  `homeDirectory` as its Effect form, and `expandHome` is the one rule
  for a leading `~` (`packages/harness/src/utils/system/platformPaths.ts`).
  Several callers bypassed the guard by calling `os.homedir()` directly,
  and that call throws when there is no passwd entry and no `HOME`: hook
  spawns, a plugin's `~` source, the doctor's and the desktop log's
  redaction, and the settings view's plugin install. The PATH probes
  (`packages/texra/src/platform/defaults/commandDirs.ts`) read `$HOME`,
  and on Windows `USERPROFILE` only for TeX.
- **A byte size** is worded by `formatBytes`
  (`packages/harness/src/utils/text/stringUtils.ts`), and every limit a
  model or a person reads uses it. Before, some limits printed raw byte
  counts and others printed binary units.
- **A dropped `file:` URL** is decoded by `filePathOfFileUrl` on the host
  (`packages/texra/src/controllers/session/droppedFiles.ts`), as the
  webview already decodes it.

## Open

1. **Two answers to "is this path inside the workspace".** `relativeToRoot`
   (`packages/harness/src/utils/system/nodeWorkspace.ts`) answers inside
   when the typed spelling _or_ the resolved spelling is inside. It
   underlies `workspaceRelativePath` and `pathToLocationIn`.
   `resolveToolPath` (`packages/harness/src/tools/pathResolution.ts`)
   answers outside when the resolved path leaves the root. Through a
   symlink to `/etc`, the drop planner and the task's files
   (`packages/texra/src/controllers/session/taskFiles.ts`) accept a file
   that the tools treat as external. Which answer holds is a security
   call. `pathToLocationIn` also writes its own `..` test instead of
   using `escapesRoot`.
2. **A workspace has two identity keys.** `canonicalizeWorkspaceRoot`
   (`nodeWorkspace.ts`, which keeps the case as typed) keys sessions,
   desktop projects and the service's sessions. `storageIdentity`
   (`packages/harness/src/platform/defaults/workspaceStorage.ts`, which
   uses the native realpath, lower case on Windows) keys the storage
   directory. On a case-insensitive volume, `~/Paper` and `~/paper` are
   two sessions over one store. The fix is to derive one key from
   `storageIdentity`. This is not reproduced, and it changes the desktop's
   project records.
3. **Whether the filesystem ignores case is decided three ways.**
   - `packages/texra/src/housekeeping/artifactFiles.ts`: Windows and macOS.
   - `packages/extension/src/frontend/comments/inlineComments.ts`:
     Windows only.
   - `packages/extension/src/frontend/system/unhandledRejectionSurface.ts`:
     Windows only.

   Whether macOS counts is the call.

4. **Two dollar formats reach a model.** `formatCostUsd` (three decimals)
   reports a child's cost, and `formatSpendUsd`
   (`packages/harness/src/agent/runtime/spendCap.ts`, four significant
   digits) reports the cap. So $0.0004 reads as "$0.000" in one and
   "$0.0004" in the other. Which format wins changes model-facing text.
5. **Lean's file-URI decoder**
   (`packages/texra/src/tools/lean/direct/leanServer.ts`, `fileUriToPath`)
   keeps `fileURLToPath`. Its result is compared with paths in native
   form, so moving it to `filePathOfFileUrl` (forward slashes) needs the
   comparison normalized first.
6. **Environment flags read two ways.** `envFlag`
   (`packages/harness/src/utils/system/envFlags.ts`) treats `true` as on.
   The CLI's validation switches (`packages/cli/src/runtime/cliEntryAgent.ts`,
   `packages/cli/src/runtime/models/validationModel.ts`) and
   `TEXRA_DESKTOP_HEADLESS` (`packages/desktop/src/main/desktopPresentation.ts`)
   accept only `1`. Moving them to `envFlag` widens what turns a test
   switch on.
7. **The trace viewer rebuilds the store's table of fact kinds.**
   `readTraceFacts` (`packages/harness/src/shared/schemas/traceDocument.ts`)
   hard-codes the goal plugin's kinds and takes the app's retired list as
   a parameter, where the store reads `toolTable`'s `factKinds`. Today
   the two agree. A plugin's new live kind would read as unavailable in
   the viewer. The viewer is a browser bundle, so the table would need a
   browser-safe form.
8. **`read_config` and `update_config` spell the `texra.` namespace**
   (`packages/texra/src/tools/setup/ConfigTools.ts`) beside the
   catalog's `namespace`, which the same file reads to slice the prefix.
9. Items 1 to 5 of the 2026-12-07 note are unchanged.

## Checked and declined

- **`os.homedir()` in `defaultNodeStorageRoot`**
  (`packages/texra/src/platform/defaults/nodeStorage.ts`): the process
  has no global store without a home, so the throw is the right failure.
  The login-shell probe
  (`packages/texra/src/platform/defaults/loginShellEnvironment.ts`) reads
  it only after `userInfo()` succeeded, so a passwd entry exists.
- **`toErrorMessage` and `causeChain` in llm and in harness**
  (`packages/llm/src/errors.ts`, `packages/llm/src/api/verdict.ts`): llm
  sits below harness, and harness's version is browser-safe on the
  schemas entry. Moving it down needs llm's entry to stay browser-safe
  too.
