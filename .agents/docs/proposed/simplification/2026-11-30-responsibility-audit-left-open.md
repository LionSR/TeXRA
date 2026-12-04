# Responsibility audit: what the 2026-11-30 run left open

Date: 2026-11-30
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `83a6f11`. It started from the open items of
`2026-11-29-responsibility-audit-left-open.md` and two read-only
comparisons: the harness against llm, and the app against its three hosts.

The PR that adds this note lands seven findings, one commit each:

- Item 1 of the 2026-11-29 note, the structural half: `pathToLocationIn`
  (`packages/harness/src/common/storage/fileLocation.ts`) holds the rule
  that `locateInWorkspace` held and returns the workspace and external
  cases of `FileLocation`; `ResolvedPath` and the field-by-field copy are
  gone, and the tool path resolver
  (`packages/harness/src/tools/pathResolution.ts`) reads it there.
  `workspaceAbsolutePath` had one caller, which now states its rule as the
  `ToolError` it wrapped the throw into.
- Item 8: the inline criticism decorations, a named directory's expansion,
  the bulk formatter, latexindent's backup cleanup, the arXiv source check
  and the LaTeX Workshop recommendation read `LATEX_EXTENSIONS`,
  `isLatexFile` or `LATEX_FILE_GLOB`
  (`packages/texra/src/shared/latexFileTypes.ts`), so a `.ltx` or `.latex`
  project is no longer skipped by them.
- Item 3, two of its three builders: `providerKeyRows`
  (`packages/texra/src/controllers/settingsView/providerKeyActions.ts`) is
  the list the settings page and the extension's quick pick both show.
- `packages/llm/src/providers/providers.ts` is deleted: the Kimi Code
  endpoint and `providerDisplayName` sit with the manifest
  (`packages/llm/src/providers/providerPlugins.ts`), `apiKeyEnvName` and
  `API_KEY_ENV_NAMES` beside the secret name
  (`packages/llm/src/providers/apiProviders.ts`).
- `decisionWrite` (`packages/harness/src/agent/runtime/runApprovalQueue.ts`)
  is the write that decides a request; the session's request handler passes
  it to its own answer in place of handing that answer over as a
  continuation.
- `platformManagerInstalled` (`packages/texra/src/utils/system/toolChecks.ts`)
  is the one rule for offering an install command. The LaTeX status carries
  its answer in place of the detected manager, and `InstallAdvice.command`
  is the command's string.
- The extension's no-folder welcome view reads the two labels
  `packages/texra/src/ui/copy/onboarding.ts` owns, and the sample command
  names its folder and bundled source once.

## Open

1. **No folder open still has three rules for a relative path** (the
   decision half of item 1 of the 2026-11-29 note). `pathToLocationIn`
   resolves it against the process's working directory; the tool path
   resolver and the delegated input files fail it with "Workspace path is
   not available." The second rule is the one `AGENTS.md` states (no ambient
   fallback), but `pathToLocationIn` is synchronous and its callers in
   `packages/harness/src/agent/runtime/run/mediaInput.ts` would turn a throw
   into a defect: they need a typed failure first.
2. **The terminal's key list is the third builder** (the rest of item 3).
   `packages/cli/src/chat/tui/forms/ProviderApiKeyForm.tsx` lists the
   providers before the key origins are read, names each without its region,
   and alone appends a coding plan's name. Reading `providerKeyRows` there
   means either an empty list while the read runs or a second, unread
   builder for that moment; the regional name is the part worth taking.
3. **A program file's name is checked by a copy of the skill name's
   pattern.** `PROGRAM_NAME`
   (`packages/harness/src/common/plugins/pluginPrograms.ts`) is the regular
   expression of `SkillNameSchema`
   (`packages/harness/src/shared/schemas/skillName.ts`) without its length
   limit and its repeated-hyphen rule, so `a--b.js` loads as a program where
   a skill or plugin of that name is rejected. Reading the schema is a
   behavior change for an installed plugin: it wants its own commit.
4. **A first non-blank line with its heading mark removed is written three
   ways**: `planSummaryLine` (`packages/harness/src/shared/schemas/plan.ts`),
   `firstLine` (`packages/harness/src/utils/text/stringUtils.ts`) and the
   skill loader (`packages/harness/src/skills/skillLoader.ts`), with
   two different heading patterns. One has to be chosen.
5. **Both GUI hosts order "show a run's file" themselves** around the app's
   `compileForDisplay`: exists, then a non-LaTeX file to the host's opener,
   then compile and show
   (`packages/extension/src/frontend/latex/openBuild.ts`,
   `packages/desktop/src/main/desktopPreviewHost.ts`). The extension builds
   a workspace file through LaTeX Workshop instead, so a shared program
   needs that as a host step, not an option.
   Checked 2026-12-04 and left: the shared part is an existence check and
   `isLatexFile` (`2026-12-04-ownership-left-open.md`).
6. Items 2, 4, 5 and 6 of the 2026-11-29 note are unchanged, and so is its
   item 9. On item 5, the session bridge logs only a defect, so the
   extension's `runHandler` repeats the defect line and is the only log of a
   typed failure.

## Checked and declined

- **`Sha256Schema` for the MCP revision key**
  (`packages/harness/src/common/plugins/mcpServers.ts`). The pattern is the
  same, but the schema is documented as a content address and the key is 32
  random bytes: sharing it would name the key wrongly.
- **One lookup under `childRunViews` and `dispatchedChildren`.** Each has
  one caller and the shared part is a three-line `flatMap`.
- **One formatter for the criticism score suffix** (`(S3/C4)`), in the
  editor diagnostic and the diagnostics tool's summary. Two callers of one
  template literal, one read by a person and one by the model.
- **Reading `ResourcesRoot` for the sample project's source.** The
  no-folder variant runs before the process layer exists.
