# Consolidation and natives: what the 2026-11-30 audit left open

Date: 2026-11-30
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or vitest provide. Four read-only
surveys (the UI kit and the terminal UI; the harness and llm; the app and
hosts outside the UI; test support, suites and scripts), each told to skip
what the 2026-11-21 to 2026-11-29 notes landed, left open or declined.
These landed in the PR that adds this note:

- `formatResultCount` and `pluralize` in the terminal's overflow markers
  (`packages/cli/src/tui/overflowText.ts`), whose callers now name the noun
  in the singular; a count of one read `… 1 previous rows`
- `toSpliced` at the two "move one item" sites in the UI kit
- `relativeWithin` beside `isPathWithin`
  (`packages/harness/src/utils/core/pathCore.ts`) at four harness sites
  that asked the containment question and then computed the relative path
  again
- `MAX_TIMEOUT_MS` for the day-long limit `PlanTool.ts` restated,
  `ProcessOutputStream` in `bash.ts`, the script call's `replay` read from
  `DispatchFactsSchema`, the xAI token `scope` its base schema declares,
  and `toBase64` (`img.ts`) at two inline encoders in `mediaInput.ts`
- `envVar` at nine environment reads in the app and the CLI that wrote its
  `Config.option` and `Effect.orDie` pipe out
- the desktop release link through `previewHost.openExternal`, and
  `Effect.partition` in `chooseLaunchModel`
- in the suites: `linesOf` (`src/test-kernel/support/fsTestUtils.ts`) for
  three copies, `vi.stubEnv` for three hand-written restores,
  `publishTestRunStart` minting the id at ten sites, and `runStart`
  (`src/test-kernel/support/sessionRows.ts`) at five hand-written rows

## Open

Item 4 of the 2026-11-29 note is unchanged: eight suites write
`Effect.flatMap(TestSession, sessionHandleOf)`, and `Continuation.vitest.ts`
and `RunListing.vitest.ts` write the same over `TestSession.open()`.

1. **The desktop e2e fixture polls the DOM by hand.**
   `packages/desktop/tests/e2e/electronApp.ts` has seven
   `page.waitForFunction` probes (the ready marker twice, `dismissOnboarding`
   and its copy in `screenshots.spec.ts`, `showLauncher`, `openWorkbench`,
   the second probe of `setSettingsTab`) that a locator assertion states
   directly, as `serviceClient.spec.ts` already does for the ready marker
   (`expect(page.locator('body')).toHaveAttribute(...)`). About forty lines.
   Not done here: it needs an Electron run on each platform, which this
   audit cannot make; run `Nightly` on the branch that does it.
2. **The programs a `program` call starts are listed by two plugin
   prompts.** `packages/texra/src/tools/registry.ts` (theory) and
   `packages/texra/src/tools/lean/plugin.ts` each write the same sentence
   over their own table for a run offered `program` without `script`. The
   harness already hands every tool's `describe` the programs and the
   offered names, and `ProgramTool.ts` has no `describe`. Moving the list
   there deletes both prompts and also lists installed and own programs,
   but it changes what the model reads and where; it is a prompt change to
   review as the resolved prompt.
3. **A 1-based line number is declared seven ways.**
   `Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))` at five app sites
   (`LspTools.ts`, `DiagnosticsTool.ts`, `InlineCommentTool.ts`), the
   harness's file-local `LineNumberSchema` (`tools/formatting.ts`) and an
   inline copy in `grep.ts`. `PositiveIntSchema` accepts the same integers
   but sends models `exclusiveMinimum: 0` in place of `minimum: 1`; either
   that or an exported line-number schema, and it wants a yes because the
   tool schema a model sees changes.
4. **`PROVIDER_ENDPOINT_SETTINGS` lists the ten backend providers by hand**
   (`packages/harness/src/shared/state/providerSettings.ts`), and
   `modelSettings.ts` checks at compile time that the list equals llm's
   `BackendProviderId`. Deriving the rows from `BACKEND_PROTOCOLS` deletes
   the check, but `HarnessRowKey` must stay an exact key union, which needs
   a mapped type and a cast. Landed by the 2026-11-30 evening sweep.
5. **`publishTestRunStart` is followed by a drain of the session log at
   twelve sites.** Draining inside the helper removes them and
   `Continuation.vitest.ts`'s `start`, and adds a wait at about thirty-five
   other callers; it needs a full kernel run on both platforms.
6. **The plan-usage chip rounds the quota percent itself**
   (`packages/texra/src/ui/progress/components/PlanUsageMeters.ts`,
   `Math.round`), where `subscriptionQuotaUsed` rounds to one decimal and
   never reads `0%` or `100%` falsely. The chip's narrow space is the
   reason to ask first.

## Checked and declined

- **`relativeWithin` in `OpenPdfTool.ts`.** The app would need it on
  `@texra-ai/worldline/node`; one site does not earn a public name.
- **The `[Pasted text #N +M lines]` chip's plural**
  (`packages/cli/src/chat/tui/input/draftAttachments.ts`). The number
  counts newlines, not lines, and `CHIP_RE` parses the text back, so the
  word changes in two places for a count that is not a line count.
- **`runStart` at the three `custom:search` rows in
  `sessionViewUpdate.vitest.ts`.** Those are display rows, whose `parent`
  carries a `uid` the draft fixture does not.
- **`formatUtcSecond` for the CLI's two `toISOString()` prints**
  (`history.ts`, `commands/service.ts`). `texra history list` prints the
  harness's full ISO timestamp, so the details view would disagree with it.
- **`Arr.union` for `[...new Set([...a, ...b])]`** (two sites) and
  **`Set.prototype.union`**: the first is no shorter, the second is not in
  the ES2024 library.
- **`Schema.is` for the two `instanceof` guards in
  `deviceAuthorization.ts`**, **`formatResultCount` in
  `formatLogData.ts`** (a first `@utils` import in `logger/`), and
  **`HOST_OS_PLATFORM` for eight `osPlatformOf(process.platform)`**: no
  shorter at any site.
- **`settle()` in `RunProgressRenderer.vitest.ts`.** One site; replacing it
  means rewriting the case around the written output.
