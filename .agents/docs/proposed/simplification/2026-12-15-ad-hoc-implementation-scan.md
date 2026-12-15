# Ad-hoc / messy-implementation scan 2026-12-15: the two standing shared-transcript candidates refused

Date: 2026-12-15
Status: proposed — the record of a scheduled audit. This run lands no
structural theme: the two concrete candidates carried forward from the
2026-12-13 and 2026-12-14 notes do not survive adversarial verification as
landable, behavior-preserving wins. The evidence is recorded here (and, for
candidate (b), in `refuted-candidates.json`) so later runs skip the ground.

Origin: the scheduled "Code quality debt analysis" run (duplicate logic,
inconsistent patterns, overly complex functions, repeated workarounds), on
`main` at `a066842`. A fifteen-agent structural-debt sweep
(scout -> five seam mappers -> four ideation agents -> shortlist -> verify)
covered `packages/{harness,texra,llm,cli,extension,desktop}/src` and
repo-root `src/`. Every scout and mapper independently reported the standard
lenses near-exhausted, consistent with the ~40 prior daily runs; the sweep
surfaced no new cross-package theme and confirmed the two recorded-open
candidates as the only concrete survivors to test.

## What this run changes

- `refuted-candidates.json` gains `DISPATCH-output-policy-resolver`
  (candidate (b) below), refused on new evidence.
- `packages/harness/src/shared/transcript/toolRowSections.ts`: a comment at
  the `holdsOutput` site now states why the tool-kind re-check is
  load-bearing (so the fold is not re-proposed), and the `fileLinkKind` TSDoc
  is corrected — it said `rowOutput` reads the field, but `dispatchSections`
  reads it and derives the `read-link`/`write-link` output that `rowOutput`
  then reads.

## Candidate (a) — untyped-input string readers — record-only

`toolRowSections.ts` (`asString`, keeps `''`; `toStringArray`),
`scriptStage.ts` (`stringOf`, drops `''`; `namesOf`) and
`toolInputPreview.ts` (five inline `typeof x === 'string'` reads) each read a
string field off an untyped tool input. The genuine repetition is the
implicit keep-`''`-vs-drop-`''` policy, written unnamed at ~12 sites across
three files — an Ousterhout repetition / one-fact-many-owners flag. Owner
placement checks out: `shared/tools` sits below `shared/transcript` with no
reverse import (layer order `utils` < `shared`), so a new
`shared/tools/toolInputFields.ts` consumed by both would create no cycle.

Refused as a standalone land, for the net-deletion gate: the keep and drop
forms are two deliberately different policies, so naming them needs two
exports plus a new file, against three-to-four deleted file-local functions
— a managed-element delta of roughly 0 to +1, and it promotes cheap
file-local helpers into cross-file contracts, which the design guide
discourages ("Exports are contracts"; single-caller/narrow extractions are
banned). Realistic net LoC is near zero. `nameOf` has real two-key-fallback
logic and stays; `namesOf` differs from `toStringArray` by a `getBasename`
map. There are no dual systems and no pass-throughs here, and the
tool-name-to-preview-field mapping is already declarative. This reaffirms
the 2026-12-14 consolidation note's open-item 2 verdict: naming the policy
would improve clarity but not reduce elements, so it stays record-only until
a larger untyped-input-reader theme supplies enough real deletions to clear
the ~200-line bar — which this sweep found it does not.

Cross-package reach is nil: a re-grep of the host packages
(`texra`, `cli`, `extension`, `desktop`) for raw tool-input field reads
returned zero relevant matches — hosts consume the projected
`ScriptCallView`/`ToolRow` model, not the raw input — so the theme is
harness-internal across ~5 files and cannot reach the audit's 20-30 file
target along this axis.

## Candidate (b) — dispatchSections output policy — refused on new evidence

`dispatchSections` (`toolRowSections.ts`) picks a `SECTION_BUILDERS` row by
tool-name classification, then computes `holdsOutput` by re-running
`isMcpToolName` / `toolDisplayKind === 'script'` / `DELEGATION_TOOLS.has`.
The recorded candidate (2026-12-13 "Still open") was to hang a per-row
`output` resolver on each builder row (parallel to the existing
`fileLinkKind`), so each row owns its full contract and the re-derivation is
deleted. Several ideation agents re-proposed exactly this.

It is refused, because the re-check is **not** a redundant re-run of the
match loop — it is a cross-cutting precedence the match does not capture, and
removing it changes behavior:

- `isEditLikeToolName` and `isMcpToolName` **overlap**. A delegated agent's
  MCP editor tool reaches this projection as `mcp:<server>/<tool>`
  (`buildMcpToolName`, produced by the Codex agent CLI,
  `packages/texra/src/tools/agentCli/codex.ts`). An MCP editor tool whose name
  both `isMcpToolName` and `isEditLikeToolName` accept — e.g.
  `mcp:server/edit`, whose tool segment normalizes to `edit` — matches the
  edit builder (row 0) first and, given `old_str`/`new_str` input, builds a
  diff. (This is an existence case, not the full overlap set: which names
  satisfy both follows from the two predicates — `isMcpToolName` on the name
  shape, `isEditLikeToolName` on the normalized name. `isEditLikeToolName`'s
  match alone, e.g. `foo_str_replace`, is edit-like but not an MCP call.)
- For such a call, `holdsOutput` is true via `isMcpToolName`, so the row is
  tagged `rendered-by-sections` (`rowOutput` -> `repeated`). A per-row edit
  resolver returning `diffStandsIn ? 'replaced-by-diff' : undefined` would
  tag it `replaced-by-diff` (`rowOutput` -> `withheld`) — an observable
  change to how the output row renders.

So the "classification decided twice" framing is wrong: the second decision
encodes the rule "an MCP call's raw output is always suppressed, even when an
edit-named MCP tool matched the edit builder and its sections show a diff
rather than the output." The fold is also
net-element-neutral by the mappers' own accounting (`-1` `fileLinkKind` field,
`+1` resolver field), well below the audit's PR bar. Recorded as
`DISPATCH-output-policy-resolver` in `refuted-candidates.json`. The edit
builder is the clearest example, but the MCP output-suppression check is
load-bearing for any MCP name that matches an earlier builder: `toolDisplayKind`
normalizes the last name segment, so an MCP name can also land on the `read`,
`write` or `script` builder (e.g. `mcp:server/read_file`), where dropping the
check would likewise change the output policy. Reopen only when no MCP tool
name can match any earlier `SECTION_BUILDERS` matcher.

## Adjacent recorded-open items — each owner/surface/format-gated

Confirmed not combinable into a behavior-preserving PR, so none widens this
run:

- `retryTransientFetch` / `withRequestTimeout` taking `Duration.Input`
  (`packages/harness/src/tools/timeouts.ts`) — `retryTransientFetch` is
  re-exported at the published `@texra-ai/worldline/plugins` entry.
- llm restating `envVar` / `PositiveIntSchema` / `CountSchema`
  (`packages/llm/src/`) — folding widens the separately-published llm entry;
  `PositiveIntSchema` is already single-source in harness `@shared/schemas`.
- `modelSelectionLabel` app -> harness move — a responsibility decision
  (2026-12-14 responsibility note item 2).
- `continuationOf` / `takesFollowUps` — a persisted `run.start` field; a
  stored-format and resume-semantics decision.
- `formatError`'s 500-char cap and `safeTerminalText` (36 callers) —
  cross-cutting behavior changes.

## Standing conclusion

The scanned debt classes are near-exhausted, now confirmed by a fresh
fifteen-agent sweep on top of ~40 prior daily runs. This run lands no
structural theme because none survives adversarial verification: candidate
(a) fails the net-deletion gate (record-only), candidate (b) is refused on
new evidence (the output-policy re-check is load-bearing for the edit/MCP
name overlap), and every adjacent open item needs an owner, surface, or
stored-format decision. The durable output is the refutation of (b) and the
in-code comment that keeps it from being re-proposed.
