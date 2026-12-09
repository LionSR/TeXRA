# Ad-hoc / messy-implementation scan 2026-12-09: one unblocked layer move landed; the rest verified-negative

Date: 2026-12-09
Status: proposed — the record of a scheduled audit. The one finding below
landed in the PR that adds this note; the verified negatives are recorded so
later runs skip the exhausted ground.

Origin: the scheduled audit for the largest ad hoc or messy areas (duplicate
logic, inconsistent patterns, overly complex functions, repeated workarounds).
Three read-only scouts swept all of `packages/*/src` against `main` at
`3e89e2a`, each told to skip everything already declined in the November–
December notes and in `.agents/docs/refuted-candidates.json`:

1. cross-file / cross-package duplicate logic foldable to one owner;
2. overly complex / long functions and repeated workarounds (largest files
   first), plus hand-written versions of Effect v4, Node, SQLite or an
   existing dependency;
3. inconsistent patterns and silent degradation, plus the two rule-based
   tool-input correctness checks (nullable-optional, `Schema.Finite`/`Int`).

All three came back verified-negative with evidence (below). The only
surviving landable item was a carried-forward layer finding that became
unblocked when #15424 merged.

## Landed in the PR that adds this note

### Image and PDF conversion moves out of the run runtime

`img.ts` (ImageMagick/GraphicsMagick detection, base64 encoding, image
resizing and PDF rasterization) sat at
`packages/harness/src/agent/runtime/run/img.ts` but imported only
`@utils/*` and `@logger`, and had one reader, `mediaInput.ts` (the run
logic). It is host-agnostic file work, so it belongs in `utils/files/`.
Open item 1 of
[`2026-12-08-layer-audit-left-open.md`](2026-12-08-layer-audit-left-open.md)
named the move and held it until #15424 (which edited the file) merged;
#15424 is now on `main`, so the move no longer conflicts.

`packages/harness/src/agent/runtime/run/img.ts` →
`packages/harness/src/utils/files/img.ts`; `mediaInput.ts`'s one import
changes from `./img` to `@utils/files/img`. The module's own imports are all
aliases (`@logger`, `@utils/files/*`, `@utils/errors/*`,
`@utils/system/execUtils`), so nothing inside it changes, and the
`Effect.fn` span labels (`img.*`) and the `ImgUtils` log channel keep their
spelling. Behaviour-preserving; `img.ts` is internal (not in the
`@texra-ai/worldline` public surface or `config/api-reports/`), so no report
diff. The import now points down a layer (`agent/` → `utils/`) instead of
sideways within the run runtime.

## Verified negatives (with the evidence, so the classes are not re-mined)

### Cross-file / cross-package duplicate folds — none

Two independent normalized-block scans (a 7-line window and a stricter
6-line window dropping imports, comments and brace-only lines, requiring a
match to cross ≥2 packages) over all `packages/*/src` `.ts`/`.tsx`, with both
sites of every cross-package hit opened. Every hit resolved to already-folded
code or shared vocabulary, not duplication:

- the tool-edit preview adapters (`desktopToolEditApproval.ts`,
  `VscodeToolEditApprovalHost.ts`) already share `stageApprovalFiles` from
  the 2026-12-08 consolidation PR; the residual `readProposedContent`/
  `dispose` bodies are genuinely per-host and declined there;
- the markdown processors (`ansiMarkdown.ts`, `katexHtmlProcessor.ts`)
  already build on the one `@ui/markdown` factory; only the import matched;
- the agent-CLI imports (`claudeAgentImport.ts`, `codexImport.ts`) already
  share `importForeignSdk`/`findCliBinary`/`binaryIfPresent` from
  `vendorPackages.ts` (the #14790 "four plugins, one structure each" dedup);
- the settings-key lists (`schemas.ts`, `settingSurfaces.ts`) import the same
  shared constants from one owner;
- the `Schema.TaggedError` field declarations (`message`,
  `cause: Schema.optional(Schema.Defect())`) are the mandated shape, shared
  vocabulary not foldable logic;
- the interrupt-answering `catchCause` pair (`requestAnswerer.ts`,
  `windowHost.ts`) is the open decision of
  [`2026-11-14-reading-a-failed-cause.md`](2026-11-14-reading-a-failed-cause.md),
  re-examined and declined on 2026-12-08 (a `catchCauseIf` fold changes
  error-channel vs interrupt semantics per site).

### Complex functions / workarounds / hand-rolled primitives — none

A brace-balance scan found the longest functions in the tree; the top ~20
were read. Each (`createChatSessionController`, `createEditorPane`,
`createSessionSurfaces`, `createWorkbenchController`, `ModelInvoker`'s turn
generator, `runLoop`/`step`/`toolUseDispatch`, `answer` in `openGuiWindow.ts`,
`configureAnsi`) earns its size through distinct per-branch behaviour or
tightly-coupled shared render/run state, not a missing data structure, a
duplicated fact, a misplaced owner, or a hand-rolled primitive; splitting any
would create the pass-through shims AGENTS.md bans. Zero
`HACK`/`FIXME`/`workaround`/`kludge` markers in `packages/*/src`. A
name-collision scan of top-level definitions found nothing defined in 4+
files except the intentional per-module `CHANNEL` constant and the golden-turn
fixtures. The shared idioms (`Stream.debounce`, `Schedule.exponential`/
`jittered`, `structuredClone`, `safe-stable-stringify`, `Arr.partition`/
`Map.groupBy`, `cappedBackoff`, `withPerKeyLane`) are single-owner and in use,
not hand-rolled.

### Inconsistent patterns / silent degradation / rule-based bugs — none

- Tool-input nullable-optional: every model-facing `Schema.optional(...)`
  routes through `optionalInput`/`timeoutMsField` in
  `packages/harness/src/tools/core/inputSchema.ts`, which apply
  `Schema.optional(Schema.NullOr(...))`. The remaining bare
  `Schema.optional(` hits under `tools/` are JSON-RPC / plugin-manifest /
  LSP-response decoders, not model tool inputs. No drift.
- `Schema.Number` in a model-facing tool input: none. All `Schema.Number`
  uses are `Schema.TaggedError` payloads, persisted/wire rows, or
  `.check(isBetween(...))` setting rows.
- `catchDecoding`: the four known sites, all over external/network/subprocess
  input (`updateChecker.ts` brew stdout, `jwtDecode.ts`, `chatgptProvider.ts`,
  `xaiProvider.ts`), none over persisted data.
- Empty `catch {}`: none; every `} catch {` carries a body and a justifying
  comment at a pure-function or boundary guard.
- Event-dropping `default: return`: zero matches.

## Standing conclusion

The scanned debt classes remain near-exhausted, as the 2026-11-25, 2026-12-03,
2026-12-04 and 2026-12-05 runs found. The `check:fact-spread` and api-report
gates hold two classes shrink-only, and the daily cadence lands the large
themes as they appear. The one genuine landable item this run was the
carried-forward layer move above (unblocked by #15424), not a theme the
scanned classes produced; no audit-PR-sized behaviour-preserving
consolidation survived verification.

## Still open (carried forward)

The open items of the 2026-12-08 layer, consolidation, layers and terminal
notes are unchanged except for item 1 of the layer note (the `img.ts` move),
landed here. The string-sort order decision recorded in
[`2026-12-04-audit-near-exhausted-and-string-order-decision.md`](2026-12-04-audit-near-exhausted-and-string-order-decision.md)
still needs the owner's call.
