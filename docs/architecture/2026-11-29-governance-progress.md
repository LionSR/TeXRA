# Architecture governance

Worktree branch `architecture-governance`, based on `2eb3916873`.
The [verification results](#verification) cover the committed batches.
[Open work](#open-work) lists the decisions that affect behavior or ownership.
The [second round](2026-11-29-governance-round-2.md) starts from the merge of this work.

## Extension package verification

The source-package check and the VSIX resource comparison both enumerate regular
files below required resource directories. Use the repository's existing
`walkFiles` implementation for traversal. The source check owns the
non-empty-directory rule. The VSIX comparison owns sorting and byte comparison.
A second directory-existence check inside the traversal was redundant because
the caller already checks existence and file type.

The source-package gate passed on the original tree and after migration.
Temporary package fixtures exercised a missing directory, an empty directory,
a directory containing only another directory, and a nested dotfile. Only the
dotfile satisfied the non-empty requirement.

## Published declaration dependencies

Both SDK builds run the harness artifact validator. Its shared specifier matcher
now drives the internal-alias, provider and undeclared-dependency checks in one
pass over the declarations that ship. The validator previously rebuilt two
import patterns and reread the declaration graph for every public entry. It now
reports the offending declaration path and import. A side-effect-only provider
import is also rejected.

Negative fixtures covered a bare provider import, a scoped provider subpath, an
internal alias, and an unrelated package with the same name prefix. This closes
item 2 of the November 29 consolidation audit.

## Extension documents

The build and both package validators now read the archive names and canonical
sources of the Marketplace README and changelog from the same table. The
source validator catches a missing root changelog even when staging still
holds an older copy. The actual VSIX passed the content verifier before and
after migration, including the Markdown links rewritten by vsce.

## Package dependency review

A TypeScript resolution scan of 1,171 tracked TS and TSX source files found
15 directed edges between packages and no package-level cycle among those
edges. The scan covered imports resolved into workspace packages under the
root compiler options. It did not cover stylesheet imports or intra-package
cycles. One edge was the standalone trace viewer importing document styles
from the desktop renderer. Its stylesheet also imported the desktop palette.

## Standalone document styles

The shared UI toolkit owns the standalone palette, document stylesheet
installation and Monaco styles used by desktop, the design harness and the
trace viewer. All three entry points import the same module. The desktop
boundary rule now also applies to TypeScript imports in the trace viewer.
A negative lint fixture confirmed that an import from the desktop renderer
fails. All three frontend bundles build, and the exported page's inline CSS
is byte-identical to the baseline.

## Harness import cycles

At the file level, resolving static TypeScript imports and re-exports while
excluding explicitly type-only edges found two runtime components with cycles.
Three tool modules formed one. Seven agent modules formed the other. At the
directory level there were 36 runtime and 14 type-only imports or re-exports
from agent to tools, and 55 runtime and 25 type-only in reverse. The directory
dependency therefore needs separate treatment from either file-level cycle.

The plugin authoring surface read the catalog service tag from the live catalog,
which loads native plugins and supplies them that same authoring surface.
The service tag and its shape now live with the plugin table contracts. The
live catalog supplies that same service key. Applying oxlint's cycle rule to
the original tool sources reported exactly those three files. It passes on the
migrated tree and runs on all harness tool source files in the lint gate.

## Resume ownership

The resume module owns the common refusal answer and follows a child run's
open call to the parent that can resume it. The follow-up sender and the
request controller both use that operation. This removes the direct import
from the resume implementation back to follow-up delivery. The refusal value,
activation decision, effect context and ordering of wake operations are
unchanged. The background-process wake regression observes the owner-resume
entry to assert that the child has already left the registry before its parent
wakes. Its assertion and the call through to actual recovery are preserved.

## Verification through the resume migration

The full Vitest run at `0b699b1562` passed all 222 test files, including
the crash conformance projects (582 passed, one skipped). The Linux test
runner used a child subreaper for the process-group teardown checks.
Workspace type checking passed. The API report, package invariants and
eight-project Effect diagnostics reported no errors in this round.

## Desktop service storage fixtures

The service client tests resolve the store of the actual workspace through the
production path function. Both the approval-policy writer and the request
reader previously selected the first directory starting with `project-`.
A Playwright fixture check created two workspaces named `project` under the
same profile and queried SQLite copies for each. It also checked the missing
store, empty directory and missing request cases. Both affected service journeys passed under Linux Electron using the pinned
binary and an isolated virtual display.

## Session surface read state

The app surface reducer records the last timestamp a top-level run showed.
Its selector computes the unseen set from that record and the current view.
The run tabs import the selector from the surface module. This removes the
two-way import and a default record allocation when scanning an untracked run.
A before-and-after check covered 72 combinations of selection, parent,
outcome and recorded timestamp, including object identity on a no-op.

The repository lint gate now checks runtime import cycles in the source of
the app, CLI, desktop, extension, LLM and trace viewer packages as well as
harness tools. A temporary two-module cycle in the app failed this rule.

## Temporary project database copies

The desktop fixtures now keep the database and WAL copy in one async
`try/finally` covering setup and the reader. A failure copying the WAL after
the database had already been copied previously left a temporary directory.
A fault-injection check reproduced the leak on the old implementation. It
leaves no copy after the fix. Synchronous and asynchronous readers were also
checked on success and failure, including access to the copied WAL after an
await. A fresh desktop build passed the two service-client journeys and the
session-restart journey that reads stored histories through an async callback.

## Desktop suite lifecycle

Three Playwright suites each keep one Electron instance for the file so later
tests can observe the state established by earlier tests. Their shared hook
now owns the profile, launch, renderer-error check and teardown, including
profile cleanup when preparing the project or initializing the app fails.
The seventeen affected Electron tests passed before and after the migration.
Fault injection exercised both initialization failures and verified removal of
the temporary profiles and exit of the launched process.

## Published declaration closure

Independent review reproduced an escaping relative import that the earlier
single-scan change accepted. The referenced file existed in the checkout,
but the tarball would omit it. The validator now requires every entry and
every relative dependency it reaches to belong to the set of regular
declaration files under `dist`. Alias rewriting and validation use the same
TypeScript syntax nodes for declaration imports, with literal source spans
for rewriting. This also covers import-equals and leaves quoted examples
and TSDoc intact.

Twelve temporary-package cases and a repeated rewrite checked escaped imports,
missing targets, symlinks, package-name prefixes and literal examples. Both
SDK builds passed with 237 harness and 26 LLM declarations.

The Vitest suite now drives the release validator with a public entry
that re-exports a declaration beside `dist`. The same test fails against
the previous validator because it accepts that package.

## Harness layer direction

The invariant gate now checks the existing harness layer order against
TypeScript-resolved source files. The ordered directories are defined in
`scripts/check-import-boundaries.mjs`; the harness guide describes their
responsibilities and links to the rule. The mutual agent/tools dependency is
the existing directory exception. Individual tool-file cycle checks still
apply inside it.

All 379 harness source files pass. Temporary violations verified relative
and aliased paths, type imports, re-exports, literal dynamic imports, root
entries and package self-references. A shadowed function named `require`
and text inside strings, comments and regexes are excluded. Resolving a
runtime-selected native plugin URL is outside this static check.

## Package imports by resolved destination

The host and app import restrictions now share their source and target
directories between oxlint and the TypeScript boundary check. A relative
path to the desktop renderer previously passed lint where the equivalent
alias failed. The invariant gate resolves imports to files, including
relative asset imports from JavaScript and TypeScript. The editor's lint
rule also catches forbidden aliases with a missing target.

The checker passed all 793 files in the governed directories. Eleven
previously accepted cross-package imports now fail, and fourteen legal
reverse or same-package references pass, including a nested directory
with a host package's name. Six unresolved forbidden aliases still fail.

The runtime cycle rule also covers every package's source directory.
Before extending it, an unrestricted run reported eight imports in the
seven agent modules involved in resume. Only those eight lines have a
lint exemption. Adding a cyclic import between two of those same files
still fails. The gate rejects an unused exemption when an import stops
forming a cycle. The outstanding design decision is recorded below.

## CLI validation workspace identity

The CLI validation scenarios now resolve the store from the data root and
the full workspace path through the production resolver. Looking up a store
by directory-name prefix could change the target of a SQL read or a policy
write when projects had the same basename. Desktop and CLI scripts now
share the existing bundled database fixture and its per-process cache.

The full CLI run validation passed. Its two-project MCP journey now uses
two workspaces named `work`. Each reached its own server, and a subsequent
task in the first workspace reused that server. The missing-binary
preflight and help path can both exit before building the fixture.

The launcher canonicalizes an existing workspace before opening its store.
The validator now resolves its temporary parent before creating its
workspaces, which also covers a Windows `TEMP` directory reached through a
junction. On Linux, a real directory alias and the production Windows
identity calculation reproduced three misses. Both storage identity
branches then read the expected SQLite rows for all three workspaces,
with and without an alias. Native Windows execution remains unverified.

## Subscription sign-in outcome

The provider's copy table owns the enabled-model sign-in message. The GUI,
terminal and headless CLI pass the account label to the selected provider.
All three previously had to bring the same provider's name and model family
to the formatter. Cancellation and result delivery still belong to each host.

Before-and-after runs with isolated OAuth and terminal I/O covered success
with and without an email, cancellation and failure for ChatGPT and Grok.
They matched for text, exit codes, JSON and NDJSON, including the ChatGPT
account ID. The six Kimi and GLM plan states also matched. Eleven existing
tests across five suites passed.

## CLI builds for desktop service tests

The desktop service fixture uses the CLI validation scripts' existing
builder. The desktop fixture owns the resource symlink, version override
and choice of host harness. The CLI package owns the build invocation and
the key for its canned model. Three Linux Electron journeys passed with
the ordinary, newer-version and host-harness variants. A failing build
still reported its diagnostics and stopped the fixture.

## Reasoning level in the GUI model picker

Each render computes the selected model's effective reasoning level once
and uses it for both the composer chip and the selected radio button. A
local forwarding function and the second effort calculation are gone. Ten
before-and-after Chromium cases matched the displayed segments, accessible
name, choices, selected state and click events. Seven existing tests passed.

## Model preferences across open hosts

The host SDK exposes `modelPickerChanges` for its shared application
store. The GUI composer follows the enabled list and saved reasoning
levels. The Models settings page follows the enabled list. The storage
keys stay inside the harness. Process-local signals still cover changes
to credentials and routes. A store without a change feed gives an
initial notification. The composer refreshes its usage meters when the
set of visible billing routes changes.

A real CLI and an already open Electron window shared one home. On the
original build, disabling a model left its switch and picker row visible
as enabled until the app restarted. The regression test now verifies both
disabling and re-enabling in the same window. In a separate PTY run,
`/effort high` moved an open composer from Medium to High.

Two SQLite connections and a counting quota reader verified the first and
last visible model on a subscription plan. Its meter appeared and
disappeared as expected. Changing effort made no additional quota request.
The public host API report and reference were regenerated.

## Provider retry delays

HTTP error mapping for OpenAI, Anthropic and Google now checks the final
rounded millisecond value against the existing nonnegative safe-integer
contract. An oversized delay previously made the error constructor throw
while handling a 503, hiding the provider's message and retry classification.
A malformed millisecond header falls back to the standard header and an
unusable standard header leaves the application's existing backoff in charge.

A real protocol adapter over simulated HTTP responses reproduced the old
failure. Nine cases verify precedence, overflow, negative and fractional
values, zero, the maximum safe integer, a past date, and preservation of
the provider's failure. Twenty tests across three protocol adapters passed.

## Verification

The full Vitest run passed all 224 files (585 tests passed, one skipped).
All static gate stages passed, including the API report, formatting,
workspace type checking and the eight Effect diagnostics projects. The
invariant checks compared the branch with its actual base `2eb3916873`.

The two packed SDKs installed into a consumer outside the workspace.
That consumer type-checked against their declarations and ran all
fourteen examples. The extension compiled and passed its real VS Code
1.125.0 host suite under Linux, covering activation, settings, webviews
and the background service's lifetime. The desktop restart and deletion
journeys also passed with the shared database fixture. The complete CLI
run validation passed with the system temporary directory reached through
a directory alias, including the two workspaces with the same basename.

## Trust review on installed plugin cards

The GUI now consults the row's existing availability check before showing
Review for a changed plugin. An unreadable manifest and unsupported code
both prevent review at the harness boundary. The old card still offered
that action in both cases. A Lit component test reproduced both failures
and verifies that a readable plugin whose trust expired still sends the
original review request. Update and Remove remain available on all three
rows.

## Open work

- The seven agent modules still form a runtime component. The two remaining
  paths return to resume through child recovery and through a tool call's
  inbox. Breaking both at session construction would change the run registry's
  responsibilities. Before that change, decide whether resume belongs on the
  registry that manages live fibers or on the session that owns persisted runs.
  Preserve launch keys, per-run serialization and scope on both paths.
- The opening message stores images sized for its first model. Follow-ups
  can be replayed to other models and store images sized across protocols.
  A common representation requires a decision about image resolution and
  persisted history. See the [SDK readiness task](../../.agents/docs/proposed/simplification/2026-11-29-agent-sdk-readiness-left-open.md).
- Opening a missing file in the extension produces a notice and a false
  result. Desktop returns a typed failure. A shared implementation needs
  a decision about what callers observe. See the [host layer audit](../../.agents/docs/proposed/simplification/2026-11-29-layer-audit-left-open.md).
- The Goal and Multi-Agent settings cards carry configuration notes but
  have no actions. Whether to display the notes or remove them is tracked
  in the [data-shape task pool](../../.agents/docs/proposed/simplification/2026-11-29-data-shapes-left-open.md).
- A terminal chat updates its launch preference separately from the current
  run's permission. The failed-write case needs a decision about retries
  when another host has since granted a permission to that run. The
  [host layer audit](../../.agents/docs/proposed/simplification/2026-11-29-layer-audit-left-open.md)
  records the two owners and the consequence of rolling back the chat setting.
