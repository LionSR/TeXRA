# Ad-hoc / messy-implementation scan 2026-12-13: a UUID minted one way, a run's rename field, the CLI usage-exit

Date: 2026-12-13
Status: proposed — the record of a scheduled audit. The three findings below
land in the PR that adds this note; the verified negatives and declined
candidates are recorded with their evidence so later runs skip the ground.

Origin: the scheduled "Code quality debt analysis" run (duplicate logic,
inconsistent patterns, overly complex functions, repeated workarounds), on
`main` at `2c47ab7`. Four read-only scouts swept the four lenses across
`packages/{harness,texra,llm,cli,extension,desktop}/src`. Three of the four
came back near-exhausted, consistent with the daily audits' standing
conclusion; one genuine cross-package inconsistency survived and is the PR's
theme, with two smaller one-owner folds beside it.

## Landed in the PR that adds this note

### A random UUID minted the one way its convention names

`identifiers.ts` states the rule beside the run-id minter: "Any other random
id is `crypto.randomUUID()`" (`packages/harness/src/shared/schemas/identifiers.ts`),
and `generateRunId` uses the global there. Fifteen files instead carried
`import { randomUUID } from 'node:crypto'` and called the bare import —
`crypto.randomUUID()` and `node:crypto`'s `randomUUID` are the same minter, so
the import was one spelling of the convention per file. All fifteen now call
the global the convention names; `installId.ts` passed the minter to
`Settings.stateOrCreate` by reference and now passes `() => crypto.randomUUID()`.
Fifteen import lines gone, seventeen call sites plus the one thunk read from
the convention. One commit. (cli `formSlot.ts`, `transcript.ts`; harness
`databaseLayer.ts`, `ModelInvoker.ts`, `loop/rows.ts`, `followUpMessages.ts`,
`WakeTool.ts`, `fsDurability.ts`; llm `chatgptProvider.ts`; texra
`service.ts`, `hostWindows.ts`, `SessionBridge.ts`, `latexPreview.ts`,
`UsageLogService.ts`, `installId.ts`.)

### A run's rename field built by one owner

`RunHeader.renderTitle` and `RunTab` both built `inlineRenameField({...})` with
the same accessible label (`'Task title'`) and the same multi-line `onRename`
that dispatches `SessionUiEvents.runtime({ kind: 'run.rename', runId, title })`,
differing only in the placement class and what closing the field does. The
shared label and dispatch now live in one `renameRunField(host, { runId, title,
className, onClose })` (`packages/texra/src/ui/progress/components/runRename.ts`),
which reuses the generic `inlineRenameField` kit field; the two sites pass
their class and close behaviour. The generic kit still knows no app event. One
commit.

### The CLI usage-exit decided once

`launchCliCommand` wrote `writeTextStderr(error.message); return
CliExitCode.Usage;` for a `CliUsageError` at two sites (the squashed-cause
`report` and the headless `Effect.sync` branch). Both now call one file-local
`usageExit(error)`. One commit.

## Verified negatives and declined candidates (with evidence, so they are not re-chased)

### Hand-written code a package covers — exhausted

The native-idiom modernization this lens targets is complete in this tree.
`.substring(`, `hasOwnProperty`, radix-less `parseInt(`, `new Promise`+
`setTimeout` sleeps, hand-rolled debounce/throttle, non-`node:` builtin
imports, `.indexOf(x) !== -1`, copy-then-reverse, `.map().flat()`: **zero**
matches outside tests. Sleeps are `Effect.sleep`/`node:timers/promises`;
debounce is `Stream.debounce`; groupBy/chunk/dedup are `Map.groupBy`/
`Arr.chunksOf`/`[...new Set()]`; retries are `Effect.retry`/`Schedule`. The
residue (`acorn` for `readDeclarations`, Ink `suspendTerminal`, openai
`ResponsesWS`) is the package-swap work already parked on owner or live-test
decisions in
[`2026-11-23-hand-written-code-a-package-covers-left-open.md`](2026-11-23-hand-written-code-a-package-covers-left-open.md).

### Overly complex functions — near-exhausted

The high-branch files are legitimate event reducers, discriminated-union
schemas, or already-declarative tables (`RUN_STATUS`, `SECTION_BUILDERS`,
`EXECUTION_ROUTES`, `STATUS_BAR_SLOTS`, …). `LOOP-phase-split-long-functions`
is refused in `refuted-candidates.json`, so nothing here was extracted into
more files. Two shapes were noted and declined:

- **`statusBarDisplay.statusKindForApproval`** is a 7-arm switch that returns
  `'question'` for `userQuestion` and `'approval'` for the rest — textbook
  "special case == general case". But the exhaustive switch with `absurd(kind)`
  is a load-bearing compile gate: a new `RequestKind` must be classified or the
  build fails. Collapsing to a ternary silently defaults new kinds. Kept.
- **`toolRowSections.dispatchSections`** re-derives the matched builder's
  output policy by re-running `isMcpToolName`/`toolDisplayKind`/
  `DELEGATION_TOOLS.has` after the match loop already held the entry. Folding
  the policy onto each `SECTION_BUILDERS` row saves ~6 lines but adds a
  per-row field; net-element-neutral, left for a data-shapes pass.

### Media-type guard in `mediaInput` — refused ground

Two scouts flagged the triplicated "is this a conveyable media mime"
(`application/pdf | audio/* | image`) across `partsForFile`, `mediaRoute` and
the `attachedMedia` loop. This is `MEDIA-one-capability-classifier` in
`refuted-candidates.json`: the readers do different I/O and all stay, the loud
failure must survive beside the visible skip, and a shared classifier scored
zero net elements. `attachedMedia`'s image arm also layers an extra
`TurnProtocolSchema.literals.some(takesImageType)` check the others do not, so
the sites are not even identical. Declined.

### CRLF→LF normalization inlined at eight sites — declined (shallow + boundary)

`.replaceAll('\r\n', '\n')` is written inline at eight sites (harness
`frontmatterFence.ts`, `gitignore.ts`, `toolEditApproval.ts`, `stringUtils.ts`,
`fsDurability.ts`; texra `ToolEditApprovalController.ts` ×2,
`CopyButtonController.ts`). A named `crlfToLf` would be shallow indirection
over a one-line primitive, and one site is a webview litController
(`CopyButtonController`, `navigator.clipboard` + `lit`) that may not import a
harness `@utils/*` module, so the fold could not even be total. This is
distinct from `normalizeLineEndings` (`/\r\n?/g`, collapses a lone CR too) and
`splitContentLines` (splits into lines); both have their own owner. Kept inline.

### sha256 / canonical-JSON spellings — package-local, owner decision

`truncatedHexId`/`sha256Hex`/`sha256` in `@utils/core/idHash` are used across
the harness, but the harness `node` entry does not re-export them. Two texra
sites hand-spell the hash (`discovery.ts` `hash('sha256', …).slice(0,16)`,
`protocol.ts`'s local `digest12`); routing them to `idHash` needs a new public
SDK export — an owner call, not a behavior-preserving audit edit. The three llm
sites (`uploadCache.ts`, `anthropicThreads.ts`, `continuation.ts`) sit below
the harness layer and differ in their input serializer (`sortedJson` vs
`JSON.stringify` vs raw), so unifying the hashing call must not unify the
serializer. Left for a package-local pass.

### Smaller inconsistencies checked and kept

- **`safeParseJson` adoption** (harness `pluginManifest.ts`, `childSource.ts`,
  `jsonStore.ts`; desktop `main.ts`; cli `validationModel.ts`): each
  hand-rolled parse has bespoke downstream handling (a typed `PluginError`, an
  `error.code` inspection, a deliberate throw/trust), so the conversions are
  not behavior-preserving. Kept.
- **Percentage formatting** (`contextUtilization.ts`, `projectTranscriptRow.ts`,
  `transcriptRow.ts`) differs in precision (`toFixed(0)` vs `toFixed(1)`),
  which reads as intentional per site. No helper added.
- **Run-file sort tail** (`runWorkspaceFiles.ts`, `runGeneratedFiles.ts`) share
  `toSorted((a,b) => a.path.localeCompare(b.path))`; a `sortRunFilesByPath`
  wrapper over one comparison is shallow. Kept.

## Still open (carried forward)

Two items above are behavior-preserving but gated on a decision rather than on
a mechanical edit, so they are not taken here:

- **The texra sha256 sites** (`discovery.ts`, `protocol.ts`) want
  `truncatedHexId`/`sha256Hex` from `@utils/core/idHash`, which needs the
  harness `node` entry to export them — an owner's call on the public surface.
- **`toolRowSections.dispatchSections`** could hang each builder's output
  policy on its `SECTION_BUILDERS` row instead of re-running the tool-kind
  classifiers after the match; net-element-neutral, for a data-shapes pass.

## Standing conclusion

The scanned debt classes remain near-exhausted. This run completes one real
cross-package inconsistency (a random UUID minted against its own convention,
fifteen files) and two small one-owner folds; the larger candidates are either
refused ground, load-bearing compile gates, or owner/serializer decisions
recorded above.
