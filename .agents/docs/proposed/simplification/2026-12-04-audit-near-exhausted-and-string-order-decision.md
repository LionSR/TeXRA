# Structural-debt audit 2026-12-04: scanned classes near-exhausted; the string-order decision

Date: 2026-12-04
Status: proposed — the record of a scheduled audit.

Origin: the scheduled audit for ad hoc / messy implementations (duplicate
logic, inconsistent patterns, overly complex functions, repeated workarounds).
Five read-only scouts swept the whole workspace:

1. duplicated logic / hand-written versions of the standard library, Node,
   Effect v4 or SQLite;
2. a single fact or decision with two or more owners;
3. shallow indirection (pass-throughs, single-caller factories, barrels, dead
   exports);
4. inconsistent patterns and options for a special case;
5. overly complex / long functions and repeated workarounds.

## Headline

The scanned classes are near-exhausted. The tree is heavily consolidated —
`check:fact-spread` and the api-report gate ratchet two of these classes
shrink-only, and the recent `main` cadence has already landed the large
themes. No scout found a substantial (≈150+ line), safe, behaviour-preserving
consolidation. No silent-degradation defects were found: `catch {}` has zero
matches, every `catchDecoding` is over a network/external response (never
persisted data), and the `default: return` sites are all exhaustive or
open-domain by design.

## Landed in the PR that adds this note

Two single-caller factories inlined (the only clean, guardrail-endorsed code
changes that survived verification):

- `createProbeMarkdownIt` folded into its sole caller
  `createBegEndEnvironmentProbe` (`packages/texra/src/ui/markdown/begEndEnvironmentProbe.ts`);
  the `probe` parameter and the now-dead export go.
- `buildInitConfig` inlined at its sole caller `init.ts`
  (`packages/cli/src/runtime/platform/initConfig.ts`); its stated
  "unit-testable without a TTY" rationale was unrealized (no test referenced
  it).

## Open: one decision for the owner — string order

The one genuine inconsistency the audit found is not a mechanical cleanup: it
is a decision about how human- and model-facing listings sort strings, and two
earlier notes already disagree on the direction, so it needs the owner's call.

There are three variants in the tree:

- **`localeCompare`** (locale- and ICU-dependent, reads better to a person, but
  machine-dependent) — 12 source sites.
- **`Order.String`** (code units, identical on every machine) — 7 sites.
- **bare default `.sort()` / `.toSorted()`** (implicit code units, neither rule
  named) — ~10 sites.

The `localeCompare` listing sites (model- and person-facing):

- `packages/cli/src/runtime/history.ts:44` — history files by path
- `packages/harness/src/agent/storage/runWorkspaceFiles.ts:71` — run workspace
  files by path
- `packages/harness/src/tools/executions/runGeneratedFiles.ts:64` — generated
  files by path
  (the three above write the identical comparator
  `(a, b) => a.path.localeCompare(b.path)`; `history.ts` sorts
  `[...files.values()]`, the other two a `files` array)
- `packages/harness/src/skills/loadSkills.ts:118` — skill names
- `packages/harness/src/skills/loadSkills.ts:332` — zip entry names
- `packages/harness/src/shared/schemas/runRecords.ts:334` — normalized file
  paths, inside a Schema decode transform
- `packages/harness/src/shared/runs/runOrdering.ts:9` — run-id string tiebreak
  after a numeric `createdAt`
- `packages/harness/src/tools/glob.ts:138` — glob results, mtime desc then path
  (a model-facing listing)
- `packages/texra/src/common/files/workspaceFileListing.ts:130` —
  `listWorkspaceFiles`, the canonical discovery helper the first three sites
  effectively re-implement
- `packages/texra/src/controllers/settingsView/modelSelection.ts:174` — models,
  leading-first then name
- `packages/texra/src/tools/lean/leanServerInfo.ts:45` — lean servers by root
- `packages/cli/src/runtime/models/enabledModels.ts:62` — models, enabled-first
  then label

The "ordinary listing" `Order.String` sites that are the same conceptual case
decided the other way: `slashRegistry.ts:122`,
`agent/runtime/loop/hooks.ts:292`, `agent/runtime/loop/step.ts:446`,
`tools/toolTable.ts:325`.

**Must stay code-unit regardless (not part of the inconsistency):** the three
digest sites whose bytes are a stable hash input —
`packages/llm/src/api/continuation.ts:27` (`sortedJson`),
`packages/harness/src/common/plugins/pluginDigest.ts:138` (plugin trust
digest), `packages/texra/src/controllers/server/protocol.ts:435` (protocol
digest). Flipping any of these would change a hash and is a correctness bug.

The decision: pick one rule for listings a person and the model read. The safe
mechanical first move, once the rule is chosen, is to route the identical path
triplet (and the bare-default sites) through one owner — `listWorkspaceFiles`
already sorts, so the three file-list sites can consume its output. Flipping
listings between locale and code-unit changes observable order (case, digits,
punctuation), so it is a product decision, not a refactor; left for the owner.

## Checked and declined (so future runs skip them)

| Candidate                                                                                                                                                                        | Why declined                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A shared media-acceptance classifier across `partsForFile` and `storedMediaPart` (`mediaInput.ts`)                                                                               | `storedMediaPart` is already the sole owner of the stored-replay accept→kind composite; `partsForFile` is a genuinely different, richer decision (PDF page-image fallback, distinct per-reason skip messages) that merely reads the same capability booleans. Reading shared boolean fields in two different decision trees is not one fact with two owners. A full consolidation would lose `partsForFile`'s skip-reason granularity and needs test coverage of its PDF/audio/skip paths first (today only `storedMediaPart`/`attachedMedia` are covered). |
| Merge `CHILD_TOOLS` {agent, program, self} and `DELEGATION_TOOLS` {agent, program, task} into one set (`scriptStage.ts`, `toolRowSections.ts`)                                   | Two genuinely different predicates that overlap only on {agent, program}. `self` is this agent re-run as a script child (not a delegation card); `task` starts a root run (a delegation card, not a script child). A shared 4-member set with exceptions would invent a false commonality — information leakage, not SSOT.                                                                                                                                                                                                                                  |
| Derive `TEX_TOOLS` (`commandDirs.ts:14`) from the `LATEX_TOOLS` catalog                                                                                                          | The three names are a representative PATH-probe set for locating a TeX bin directory; deriving the full catalog would change which binaries are globbed and so which directories land on PATH. Behaviour-affecting for ~1 saved line.                                                                                                                                                                                                                                                                                                                       |
| Couple the native-binary platform key sets `PLATFORM_PACKAGES` (`claudeAgentImport.ts`) and `PLATFORM_INFO` (`codexImport.ts`) via a shared `satisfies Record<Platform, …>` type | Keyed by what each vendor's npm packages exist for — two independent facts that coincide at six platforms today. A shared type would forbid a legitimate future divergence. Only the `${process.platform}-${process.arch}` lookup key is truly shared (~2 lines).                                                                                                                                                                                                                                                                                           |
| Share the `~4 chars/token` heuristic between `validationModel.ts:776` and `contextTokens.ts`                                                                                     | The validation model stringifies the raw wire `turn.messages` to synthesize a provider count — a deliberately crude bound over a different data shape than `estimateMessageTokens` (which walks `HistoryMessage[]`). Only the magic `4` overlaps.                                                                                                                                                                                                                                                                                                           |
| Fold `createConversationTranscript` (`cli/runtime/history/conversationFormat.ts:33`) into `buildConversationMessages`                                                            | A pass-through that fixes one scope literal, but it fits the guardrail's allowed exception (narrowing a file-local function to one public entry).                                                                                                                                                                                                                                                                                                                                                                                                           |
| Extract `agentCall`'s child-resolution block (`AgentTool.ts`) into a helper                                                                                                      | It has one caller, so it would be a single-caller extraction, which the guardrails ban. The function is long but its phases are genuinely coupled through threaded local state.                                                                                                                                                                                                                                                                                                                                                                             |
| Collapse `TurnUsage`'s nullable token counts (`?? 0` at ~20 sites) to non-nullable                                                                                               | `null` means "the provider did not report this count," deliberately distinct from a reported 0; `anthropicCost` steers on the distinction. Collapsing erases real information.                                                                                                                                                                                                                                                                                                                                                                              |
| Convert `[...new Set(...)]` (24 sites) to `Arr.dedupe`, or inline comparators to `Arr.sortWith(Order…)`                                                                          | Zero or negative line change; the repo mixes `Set` for bare expressions and `Arr`/`Order` inside pipelines on purpose.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
