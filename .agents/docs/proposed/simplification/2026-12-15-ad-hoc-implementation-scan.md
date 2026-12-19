# The ad hoc implementation scan: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled "code quality debt analysis" audit (duplicate logic,
inconsistent patterns, overly complex functions, repeated workarounds),
which swept `packages/*/src` on 2026-11-25, 2026-12-03, 2026-12-05,
2026-12-11, 2026-12-13, 2026-12-15 and 2026-12-19. Each run found the scanned
classes near-exhausted and landed one small theme or none. This note replaces
the six daily notes, whose text is in git history. What is left is decided by
an owner, not by a refactor, and the list of candidates already examined
is kept so a later run does not chase them again.

The 2026-12-19 run read every package again, in four parallel domain passes
(app and hosts; harness and llm; agent runtime, tools and schemas;
`packages/cli` and the trace viewer, which no earlier sweep had taken as a
dedicated domain pass — the trace viewer was untouched, and `packages/cli`
had only the incidental items already in "Checked and left" below (its
`build-bundle.mjs` `catch {}` and the `statusBarDisplay.ts` and
`ansiMarkdown.ts` long functions)). It confirmed the classes exhausted, landed
the one decision-free consolidation left (the usage counter set, below), and
resolved the sort item (old item 3) as a false candidate. The rest stands as
owner-gated.

## Open

1. **The window host computes "offered members" beside its owner.**
   `capabilitiesOf` (`packages/texra/src/controllers/server/windowHost.ts`)
   computes the same fact as `offeredMembers`
   (`packages/texra/src/tools/editorHost.ts`): the keys of a
   host-capability record whose value the host left defined. It does so
   over `HostCapabilitySchema.literals`, with a `notices` to `emit` special
   case. Routing it through `offeredMembers` keeps that special case, so
   it is a judgment call for an owner pass, not a mechanical third caller.
2. **Two app sites spell a truncated sha256 by hand.**
   `packages/texra/src/controllers/server/discovery.ts` takes the first 16
   hex digits of a path's hash, and `digest12` in
   `packages/texra/src/controllers/server/protocol.ts` the first 12 of a
   value's JSON text. The harness owns `truncatedHexId` and `sha256Hex`
   (`packages/harness/src/utils/core/idHash.ts`), but its `node` entry does
   not export them. Routing the two sites there needs a new public SDK
   export, which is the owner's call. The two sites are one readable line
   each (`hash('sha256', …, 'hex').slice(0, n)`); adding `sha256Hex` and
   `truncatedHexId` to the api-reported `/node` surface grows a published
   contract to delete ~2 lines, which cuts against "exports are contracts,
   default to file-local." So the owner decides whether the `/node` surface
   should carry id-hashing primitives at all; absent that, the two sites
   stay file-local. (2026-12-19: re-read, unchanged.)
3. **The subscription device-code dialog is rendered by each GUI host.**
   The fallback line, the copy-failure warning and the loopback-port error
   are shared. What remains duplicated between
   `packages/extension/src/frontend/auth/subscriptionSignIn.ts` and
   `packages/desktop/src/main/desktopSignInPresenters.ts` is the dialog
   scaffolding: copy the code, build the steps, show one dialog with an
   "open verification page" button. The two differ only in the dialog
   primitive (one returns a label, the other the value). Collapsing them is
   worth doing only with a shared one-button GUI dialog helper, which the
   hosts do not have. Owner's call on whether that helper should exist.
4. **A JavaScript lexer for a program file's header.** `readDeclarations`
   (`packages/harness/src/common/plugins/pluginPrograms.ts`, about 135
   lines) could be about 20 lines of `acorn`, already a transitive
   dependency. It would be a new dependency of the published SDK and
   changes the failure mode: a syntax error anywhere would reject a program
   whose header is fine, where the hand-written reader stops after two
   statements. Owner's call.
5. **base64url, hex and CORS headers by hand in the Supabase functions**
   (`supabase/functions/auth-device/crypto.ts`,
   `supabase/functions/_shared/cors.ts`). The standard encoding module and
   a CORS middleware cover them, but no Deno runs in an audit session, so
   neither the import-map change nor the middleware (which follows moving
   the non-Hono functions to Hono) can be verified there.

## Checked and left

- **Listings sort strings in three ways** (was Open item 3, 2026-12-19). Read
  in full: not one fact with three owners. The two sites that sort before
  hashing — `pluginDigest.ts` (the files of a plugin, before its content
  address) and `protocol.ts`'s `PROTOCOL.digest` (the shapes, "the two ends
  of a link may run under different locales") — must use code-unit
  `Order.String`, or a locale would change the digest; `localeCompare` there
  would be a bug. The user-facing listings (`workspaceFileListing`'s
  `sortedPaths`, the model labels in `enabledModels.ts`) deliberately use
  locale order, and several `localeCompare` sites (`modelSelection.ts`,
  `agentCliModel.ts`) compare ISO release-date strings, where the comparator
  is immaterial. Each site already holds the right comparator for its fact;
  there is no single rule to own. Removed from Open.
- **The additive usage counter set had two owners.** `sumUsageStats`
  (`packages/harness/src/shared/schemas/usage.ts`) hand-listed all eight
  counters as `total.X += usage.X ?? 0`, while `USAGE_COUNTER_KEYS =
  Struct.keys(EMPTY_USAGE)` already names the set and `isEmptyUsage` already
  loops over it; a new counter (as `cacheWriteTokens` and
  `toolUsePromptTokens` were) had to be added in both places. Fixed this run:
  the eight lines are one loop over `USAGE_COUNTER_KEYS`, behavior-preserving,
  no decision. The per-protocol and per-boundary usage mappings
  (`api/anthropicMessages.ts`, `api/googleInteractions.ts`,
  `api/openaiResponsesCodec.ts`, `run/pricing.ts`, the UI panels) are distinct
  boundary conversions, not duplicates, and stay.
- **The untyped-input string readers.** `asString` and `toStringArray`
  (`packages/harness/src/shared/transcript/toolRowSections.ts`),
  `stringOf` and `namesOf`
  (`packages/harness/src/shared/transcript/scriptStage.ts`) and the inline
  reads in `packages/harness/src/shared/tools/toolInputPreview.ts` each
  read a string field off an untyped tool input, some keeping `''` and
  some dropping it. Naming the two policies needs two exports and a new
  file against three or four deleted file-local functions: no fewer
  elements. Hosts read the projected row model, not the raw input, so the
  theme does not reach beyond these files.
- **`statusKindForApproval`** (the terminal's status bar) is a switch that
  returns `'question'` for one kind and `'approval'` for the rest, but the
  exhaustive switch is a compile gate: a new request kind must be
  classified or the build fails.
- **CRLF to LF written inline** (`.replaceAll('\r\n', '\n')` at about
  eight sites in the harness and the app): a named helper would only
  forward a one-line primitive, and one site is a webview controller that
  may not import a harness utility. It is distinct from
  `normalizeLineEndings`, which collapses a lone CR too.
- **The three llm sha256 sites** (`uploadCache.ts`, `anthropicThreads.ts`
  and `continuation.ts` under `packages/llm/src/api/`) sit below the
  harness layer and differ in their input serializer, so sharing the hash
  call must not share the serializer.
- **`safeParseJson` adoption**: each remaining hand-written parse has its
  own handling after it (a typed plugin error, an error-code inspection, a
  deliberate throw), so the conversions are not behavior-preserving.
- **Percentage formatting** differs in precision per site on purpose; no
  helper.
- **Declared generic type parameters.** After `SlashFormProps` and
  `ToolAvailabilityChecks` lost theirs, every other declared generic in
  `packages/*/src` that was checked is instantiated with a concrete
  argument somewhere or forwarded from an enclosing generic function.
- **"Price the turn, then report the same usage"**
  (`packages/harness/src/agent/runtime/ModelInvoker.ts`,
  `packages/harness/src/agent/runtime/run/modelCall.ts`): `priceTurnUsage`
  stamps a stored row and `reportUsage` is list-price telemetry that writes
  none. Merging couples the two for about seven lines.
- **"Make an orphaned run top-level"**
  (`packages/harness/src/shared/session/sessionViewUpdate.ts`, two sites):
  the shared core is two lines and the parent clear differs, so a helper
  needs a flag.
- **`googleInteractions.ts`'s repeated invalid-request `ModelError`**: each
  message is a distinct fact of its site; a table column would be a special
  case written as data.
- **`catch {}` in a CLI build script.**
  `packages/cli/scripts/build-bundle.mjs` holds one inside a
  generated-script string literal. It is not shipped runtime code; recorded
  so a later audit checks it again before claiming there are none.
- **`catchDecoding` sites** (the CLI's update check, the JWT decode, the
  ChatGPT and xAI providers): all over external, network or subprocess
  replies, none over persisted data.
- **`HistoryQueryRefused.reason`** looks like a message, but
  `packages/harness/src/tools/executions/queryAction.ts` branches on it: a
  real kind.
- **`withLogChannel` named per statement** is correct where the logs run
  on a forked fiber, in a detached callback or in a scope finalizer,
  outside the enclosing function's annotation:
  `packages/texra/src/tools/lean/direct/leanServer.ts`,
  `packages/harness/src/tools/jsonRpc.ts`,
  `packages/texra/src/controllers/server/serve.ts` and parts of
  `packages/texra/src/telemetry/UsageLogService.ts`. `compileForDisplay`
  (`packages/texra/src/controllers/approval/latexPreview.ts`) and
  `compileTikzPictures` (`packages/texra/src/latex/tikzPictures.ts`) keep
  inline channels too: both call `compileLatex2Pdf`, which logs on its
  caller's channel, and an outer aspect would move those lines.
- **`apiKeys ?? environmentApiKeys()`** at three service-boundary sites:
  about five lines, each with a different payload shape.
- **A `toneClass(tone)` owner for the `tone-${tone}` class name**, written
  at about fifteen render sites: the helper would only forward, and each
  site already reads its tone from a copy owner.
- **Merging other same-shaped literal unions**: `WaVariant`
  (`packages/texra/src/ui/wa/waVariant.ts`) was the only one duplicated as
  the same fact; the rest are distinct facts that share members.
- **Long functions.** `createEditorPane`
  (`packages/desktop/src/renderer/editorPane.ts`), `buildStatusBarDisplay`
  (`packages/cli/src/chat/tui/panes/statusBarDisplay.ts`), `configureAnsi`
  (`packages/cli/src/chat/tui/render/ansiMarkdown.ts`) and the `shared`
  dispatcher in `packages/texra/src/controllers/session/openGuiWindow.ts`
  were each read in full. What is left in them is a split into
  single-caller steps, which `.agents/docs/refuted-candidates.json`
  rejects (`LOOP-phase-split-long-functions`); the duplication and data
  shapes inside them already landed.
- **Parallel switches over one union** (the transcript-row union across
  the terminal renderer, the run archive and the row model; the
  request-kind switches across the modal, the status bar, the queue and
  the headless adapter): same union, different work per site, each
  exhaustive. Not copy-paste.
- **Decision-gated neighbours that do not combine into one change**:
  llm restating `PositiveIntSchema` and `CountSchema`
  (`packages/llm/src/protocol.ts`), where sharing would widen the
  separately published llm entry; `continuationOf` and `takesFollowUps`, a
  persisted `run.start` field; and `formatError`'s 500-character cap and
  `safeTerminalText`, whose change would reach every caller.
