# Consolidation and natives: what the 2026-12-03 audit left open

Date: 2026-12-03
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or vitest provide. Three read-only
surveys (the harness and llm; the app and hosts; test support, suites and
scripts), each told to skip what the 2026-11-19 to 2026-12-02 notes landed,
left open or declined. Production code is close to exhausted for this kind
of find: the two production surveys compared every repeated declaration
name and every repeated block and returned seven candidates, about forty
lines. Most of what landed is in the suites.

These landed in the PR that adds this note:

- one declaration of a script throw's `name`, `message` and `stack`
  (`ThrownFields`, `packages/harness/src/agent/codeSandbox/protocol.ts`) for
  the wire's `Threw` end, the worker's decode and the host's `ScriptFault`
- `testSessionHandle` (`src/test-kernel/support/testKernel.ts`) for the ten
  suites that wrote `Effect.flatMap(TestSession, sessionHandleOf)`: item 4
  of the 2026-11-29 note
- `toolUseLoopLayer` and `finishedCallIds`
  (`src/test-kernel/support/scriptedRunLayers.ts`) for the four suites that
  composed the tool-use loop's layers, five times in all
- `autoDecideRequests` in
  `packages/harness/test/tools/ConcurrentToolEditApprovalHandlers.vitest.ts`,
  which tailed the log and published its decision by hand
- no `Effect.scoped` around a whole test body in eight suites: `it.effect`
  and `it.live` close a scope per test, in a `layer` block too
- `vi.stubGlobal` and `vi.unstubAllGlobals` in the Lit DOM helper
  (`src/test-kernel/progressView/litComponentTestUtils.ts`), which kept a
  key list, a map of previous values and a restore loop
- `vi.restoreAllMocks` in three CLI suites that kept a handle per spy,
  `Response.json` at two hand-built JSON responses, and `errnoError` at one
  hand-built errno

## Open

Items 1, 2, 3, 5 and 6 of the 2026-11-30 note are unchanged.

1. **`pricing.vitest.ts` restates `testBinding`.**
   `packages/harness/test/agent/runtime/run/pricing.vitest.ts` builds its
   bound Anthropic model field by field, the body of `testBinding` in
   `src/test-kernel/support/scriptedRunLayers.ts`. That module reaches the
   fake host through `nativeToolTestLayer`, so importing it moves the suite
   from the pure tier to the kernel tier; `testBinding` would first move to
   a host-free module.
2. **`flushAsyncWork` waits two event-loop turns**
   (`src/test-kernel/desktop/DesktopSettingsIpc.vitest.ts`), a fixed wait
   where `vi.waitFor` on the config value states what the test needs. Not
   done here: it changes what the test synchronizes on, which wants a run
   on both platforms.
3. **`UtilsCore.vitest.ts`'s "finishes a write" case**
   (`packages/harness/test/utils/UtilsCore.vitest.ts`) runs an Effect with
   `Effect.runPromise` inside a plain `it`, over `mkdtempSync` and a
   `try`/`finally`. `it.live` with `makeTempDirectoryScoped` is the form
   `src/test-kernel/AGENTS.md` asks for.
4. **The validation model id is a local constant in five suites** and an
   inline literal in about a dozen more, each tied to the `openai` key
   `validationHost` stores (`src/test-kernel/support/storeFaults.ts`). An
   exported constant beside `validationHost` names the coupling; it saves
   few lines.

## Checked and declined

- **`entryDetail` in the `texra service` log sink**
  (`packages/cli/src/commands/service.ts`), as the extension's and the
  desktop's sinks use it. That sink is installed as trusted, so its
  entries are not redacted, and its output is kept in `run/serve.log`:
  printing every annotation there would write more unredacted fields to
  disk than the cause and `data` it prints today. Whether a sink whose
  output is a file should be trusted at all is a separate question for
  the owner.
- **A shared "is this a web address" helper** for
  `packages/desktop/src/renderer/main.ts`,
  `packages/desktop/src/main/desktopWindow.ts` and
  `packages/texra/src/latex/overleafProject.ts`: each is `URL.parse` and a
  two-protocol test, two lines a helper would not shorten.
- **One filter-field keydown handler** for
  `packages/texra/src/ui/progress/components/ModelPicker.ts` and
  `packages/desktop/src/renderer/desktopCommandPalette.ts`: the parts are
  already shared (`isCommitEnter`, `listMoveOfKey`, `nextListIndex`); what
  is left differs in how each commits and clamps.
- **A shared longest-backtick-run** for the chat export's fenced block and
  the terminal's code span: one expression at two sites.
- **`Sha256Schema` for the MCP revision key**
  (`packages/harness/src/common/plugins/mcpServers.ts`): the same pattern,
  but the key is random bytes, not a digest.
- **A `Map` built from `flatMap` in `listRunWorkspaceFiles`**
  (`packages/harness/src/agent/storage/runWorkspaceFiles.ts`): no shorter.
- **`BashApprovalPrompt.vitest.ts` on `autoDecideRequests`**: it waits for
  the first opened request, a signal the helper does not give.
- **`Effect.scoped` in `sessionEvents.vitest.ts`,
  `RunProgressRenderer.vitest.ts`, `TaskFiles.vitest.ts` and
  `processLayer.vitest.ts`**: each closes a scope before the test ends, on
  purpose.
- **`restoreMocks` or `unstubGlobals` in `vitest.config.mjs`**: both reset
  before each test, which would undo what a `beforeAll` set up.
- **The scripts.** Every argument parse is `parseArgs`, every tree walk is
  `scripts/walkFiles.mjs`, and the `run` wrappers differ in stdio and exit
  handling.
