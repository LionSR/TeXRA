# Ad-hoc implementation scan: what the 2026-12-03 run landed and left

Date: 2026-12-03
Status: proposed (the three findings below landed in the PR that adds this
note; the "checked and left" sites are recorded so later runs skip them)

Origin: the scheduled audit for the largest ad hoc or messy areas. Four
read-only scans ran in parallel over the least-swept subtrees, each against
`main` at `7c2a341`: the LaTeX subsystem (`packages/texra/src/latex/` and the
LaTeX tool files), the tool plugins (`packages/texra/src/tools/`), the CLI
chat and commands (`packages/cli/src/chat/`, `.../commands/`), and the
host-neutral app controllers (`packages/texra/src/controllers/`).

**Headline: these areas are near-exhausted.** The harness core and the app's
controllers, UI copy/tone, agent-CLI plugins, and session surfaces have been
swept daily for weeks; the four scans found no large (>200-line)
behavior-preserving theme that was both new and mechanical. What survived
verification were three small repetition/one-owner cuts, landed in this PR,
plus a documented set of sites that read as debt but are correct.

## What landed

### 1. A program names its log channel once, not per statement

`withLogChannel(CHANNEL)` sets the channel for every `Effect.log*` in the
effect it wraps, and annotations nest, so the canonical form
(`packages/harness/src/logger/effectLog.ts`, and sibling files
`arxivProcessor.ts`, `latexindentpt.ts`, `texfmt.ts`, `texcount.ts`) names it
**once** as an `Effect.fn(…, withLogChannel(CHANNEL))` aspect and lets inner
logs inherit it. The conversion is behavior-preserving only when a function
has no nested callee that logs without its own channel — such a callee's
lines, previously on the ambient channel, would otherwise be re-attributed to
the aspect. Seven functions across five modules met that bar and were
converted (every log kept the same channel):

- `indentLatexFilesInDirectory` (`packages/texra/src/latex/formatter/indentDirectory.ts`)
  — nine inline attachments, incl. the nested `formatFile`; `runLatexIndent` /
  `runTexFmt` set their own channels, which nest and win.
- `createStandalone`, `extractTikzPictures`
  (`packages/texra/src/latex/tikzPictures.ts`) — no logging callees.
- `deleteWithAuxFiles`, `readFileWithFallback`
  (`packages/texra/src/controllers/approval/latexPreview.ts`) —
  `removeBestEffort` was already inline-wrapped with the same channel; the
  reader has no nested logs.
- `PlanTool.requestApproval` (`packages/harness/src/tools/plan/PlanTool.ts`)
  — five inline attachments, one inside a local closure called in-body; its
  callees emit no logs or carry their own channel.
- `UsageLogService.sendNextBatch`
  (`packages/texra/src/telemetry/UsageLogService.ts`) — four inline
  attachments. (`log` and `backgroundFlush` in the same file already use the
  aspect form.)

Left inline (the `compileLatex2Pdf` callee rule above): `compileForDisplay`
(`latexPreview.ts`) and `compileTikzPictures` (`tikzPictures.ts`) both call
`compileLatex2Pdf` (`packages/texra/src/latex/texTools.ts`), which logs
without a channel and is documented to take the caller's. An outer aspect
would re-channel those lines (the fig command's `FigCommands` for the TikZ
path, the ambient channel for the preview path), so these two keep their
channels on the direct log statements only — flagged in review on the first
revision of this PR and reverted.

### 2. One owner for a capability record's offered members

The fact "the keys of a host-capability record whose value the host left
defined" was written twice as an inline `Object.entries(record).flatMap(…)`:
`editorRegistry.of` (`packages/texra/src/tools/editorHost.ts`) and the setup
plugin's `serves` (`packages/texra/src/tools/registry.ts`). Extracted as
`offeredMembers` in `editorHost.ts`, called from both.

### 3. One fallback for a probe whose failure is not its answer

`ProbeEnvironmentTool`'s `probe` (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`)
repeated the idiom `Effect.catch((failure) => Effect.logWarning(label +
failure.message).pipe(withLogChannel(CHANNEL), Effect.as(value)))` three
times — the setup-credential check, the ChatGPT subscription probe, and the
stored-key listing, each turning an unanswered probe into a named value
rather than a false "no". Folded into a file-local `probeFallback(label,
value)`.

## Checked and left: `withLogChannel` sites that are correctly per-statement

These read as the same "named per statement" debt but are **not**, because the
logs run on a forked fiber, in a detached callback, or in a scope finalizer —
outside the enclosing `Effect.fn`'s annotation scope — so each log must carry
its own channel. Do not convert them to an outer aspect:

- `packages/texra/src/tools/lean/direct/leanServer.ts`: the channel is on the
  `connectJsonRpcProcess` callbacks (`onNotification`'s cases, `onStderr`,
  the `end` handler, `ignoreMalformed`) and the cached `shutdown` finalizer,
  all invoked on the connection's fiber, not within `LeanServer.make`.
- `packages/harness/src/tools/jsonRpc.ts`: `dispatch` runs under
  `Stream.runForEach` on a `forkScoped` fiber, and the other logs are in
  `Effect.fnUntraced` catch handlers on forked stream fibers.
- `packages/texra/src/controllers/server/serve.ts`: `lookup` has a single
  in-body log (converting one log is net-neutral churn); the `serve` logs sit
  across its setup and callbacks.
- `packages/texra/src/telemetry/UsageLogService.ts`: `drain`,
  `drainAndStop` (its warning log is inside a `forkChild`) and
  `backgroundFlush` (its channel is on the `catchDefect` aspect) keep their
  inline channels.

## Checked and left: no theme

- **Controllers** (`packages/texra/src/controllers/`): the large files are
  deep, table-driven modules (`server/protocol.ts`'s generated RPC records,
  `session/openGuiWindow.ts`'s one-switch dispatch, the host-binding tables).
  Error handling is Effect-native throughout. The only new micro-candidate —
  `apiKeys ?? environmentApiKeys()` written at three service-boundary sites
  (`server/client.ts`, `server/serviceSession.ts`, `serviceSession.ts`) — is
  ~5 LOC and each site carries a different payload shape, so a shared helper
  saves little; left.
- **CLI chat/commands**: status tone/colour/copy already read one owner
  (`TONE_PAINT`, `runStatus`, `@ui/copy/*`); the per-card frame colour is
  already recorded open (`2026-12-02-one-interaction-left-open.md` item 1).
  The one multi-instance candidate — a shared `ScrollableConfirmCard` over the
  five approval modals' `useWindowSize` + `scrollableModalTextRowsBudget` +
  `ScrollableModalText` scaffolding — risks becoming a wide shallow wrapper
  with an `extraLines`/`extraFixedRows` options bag, so it needs a design call
  before it is worth taking. **Closed on 2026-12-04** without that wrapper:
  `ConfirmCard` takes the card's rows and hands its body the rest, so
  `scrollableModalTextRowsBudget` and its `extraFixedRows` are gone.
- **Tool plugins**: already consolidated (`vendorPackages.ts`,
  `availabilityProbes.ts`, `agentCliShared.ts`, `diagnosticFormatting.ts`).
  The theory/lean4 identical `prompt` rule is recorded open
  (`2026-12-01-evening-design-left-open.md` item 1) and needs a run-loop
  `describe` change, not a mechanical cut.

## Still open: recorded, not taken

- **`windowHost.capabilitiesOf`** (`packages/texra/src/controllers/server/windowHost.ts`)
  computes the same "offered members" fact as `offeredMembers` above, but over
  `HostCapabilitySchema.literals` with a `notices`→`emit` special case. Routing
  it through `offeredMembers` would need that special case kept, so it is a
  judgment call, not a mechanical third caller. Left for an owner pass.
