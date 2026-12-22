# TeXRA repository guide

TeXRA helps academics with writing, research and document processing using
LLMs. It ships as a VS Code extension, an Electron desktop app and a terminal
CLI (`texra`): three hosts over one host-agnostic core. This file holds the
rules every change needs and what the tree won't tell you. `CLAUDE.md` only
imports it.

Read the nested guide before working in its subtree:

- [`packages/harness/AGENTS.md`](packages/harness/AGENTS.md): settings and
  storage access, agent execution, the run loop, events, tool input schemas.
- [`packages/texra/AGENTS.md`](packages/texra/AGENTS.md): the app and its UI
  toolkit.
- [`packages/extension/src/AGENTS.md`](packages/extension/src/AGENTS.md):
  webviews, error surfacing.
- [`src/test-kernel/AGENTS.md`](src/test-kernel/AGENTS.md): what to test, test
  tiers, fixtures. Its live-LLM, journeys and E2E rules also bind
  `packages/llm` and `packages/desktop/tests/e2e`.

## Commands

```bash
corepack pnpm install
npm run compile:fast      # build (esbuild + Vite); watch:fast, package:fast, build:fast
npm run typecheck         # builds strip types and do NOT check them
npm run gate              # the static CI jobs: lint + invariants, docs, typecheck + format
npm run gate:effect       # Effect diagnostics: nightly, or when a change is Effect-heavy
npm run test:watch        # while editing: reruns what a save reaches
npm run test:changed      # suites reachable from uncommitted edits
npm run test:pure         # the host-free tier (~5s)
npm test                  # the full suite: once, before opening a PR
npm run format
npm run docgen            # after a public-surface or TSDoc edit in harness or llm
```

**Check a change once.** While working, run the suites for what you changed
(`test:changed`, or the one file). When the change is finished, run
`npm run gate` and `npm test` once each, then open the PR; `gate` includes the
typecheck, lint and format checks, so don't also run those. A docs-only change
needs `npm run gate:docs` and `npm run format:check` alone. After a fix, rerun
what failed, not everything. Don't rerun a passing suite, build a baseline to
compare against, or benchmark unless the task asks. Check further where a
mistake is expensive: stored formats, credentials, run-history writes, a
release, or a defect that is hard to reproduce.

**CI runs no tests on a pull request**, only the static gate and a compile of
the extension, so your `npm test` is the only run before a change lands. Every
suite runs nightly on `main` (`.github/workflows/nightly.yml`).
`gh workflow run Nightly --ref <branch>` runs them on a branch whose risk is a
platform or a host.

Commits use [Conventional Commits](https://www.conventionalcommits.org) with a
present-tense summary under 72 characters. If the pre-commit hook reformats a
file, stage the output and commit again. Changes land on `main` through one PR
per change; a `refactor:` / `simplify:` / `consolidate` / `dedupe` / `extract`
PR fills the `## Net elements (R6)` and `## Consumer counts (R8)` sections of
`.github/PULL_REQUEST_TEMPLATE.md`.

In a git worktree, run `corepack pnpm install` first, and run the tools from
inside it: oxfmt ignores `.claude/`, so formatting a worktree there from the main
checkout checks nothing and reports success. Stage explicit paths; other
sessions may share the tree.

Before merging, read every reviewer's inline comments, not only the summaries,
and fix or answer each one. A push does not start another TeXRA review; the
`re-review` label does. Never dismiss someone else's review. Merge a stack from
the bottom and keep each base branch until the PR above it targets `main`:
deleting the branch can close that PR.

## TeXRA 1.0 direction

TeXRA 1.0 is developed on `main`, with breaking changes to the application and
its stored state, and has not shipped. `release/0.40` carries focused fixes
under the released contracts.

- Say **project** for the user's working unit and **paper** only for an actual
  scholarly document.
- SQLite is the authoritative store for persistent application state. Research
  files stay ordinary files; JSON is for configuration, interchange and export.
- Asynchronous logic is Effect services, layers, scoped resources, typed errors
  and structured concurrency, run only at the host, tool and SDK boundaries.
  Pure computation stays plain TypeScript.
- Check what Effect, SQLite, Node and the host APIs already provide before
  writing infrastructure.

### Compatibility and format retirement

1.0 keeps no compatibility with earlier persisted data, config shapes, agent
YAML fields or flags. Add no legacy readers, aliases, migrations, dual-format
unions or adapters for an old internal interface; delete existing ones on
sight, with their schemas, fixtures and tests. Never delete existing user data:
initialize new state beside it.

The only exceptions are formats with consumers outside TeXRA and wire protocols
TeXRA still supports: normalize those once at the boundary and reject anything
else with a clear error. `trace.json` is not an exception. `config.json` is
additive-only from 1.0: a key may be added, and a released key keeps its
meaning.

## Layout

A pnpm workspace in three layers:

- `packages/harness/src` (`@texra-ai/worldline`): the Effect-only harness and
  its SDK surface.
- `packages/texra/src` (`@texra-ai/texra`): the app: plugins, LaTeX, the UI kit
  (`@ui/*`) and host-neutral orchestration (`controllers/`).
- `packages/llm`: model access.
- `packages/extension`, `packages/desktop`, `packages/cli`,
  `packages/trace-viewer`: hosts and apps over them. A host's own request
  handling sits beside the view it serves.
- A suite that tests one package lives in that package's `test/`; repo-root
  `src/` holds the suites that compose several (`src/README.md`).

**The harness boundary is frozen.** The app and hosts reach the harness only
through `@texra-ai/worldline` and its subpaths. The harness imports nothing
from the app, and harness, app and llm import no host layer.
`scripts/check-import-boundaries.mjs` enforces the harness's and the app's side
of this, lint the rest and the bans on `Effect.run*`, `new AbortController()`,
`new Promise`, `.then(` and `!`; the lint zones are tables in
`oxlint.config.mts`, where a new zone, ban or exemption is one entry.

Use the path aliases in `tsconfig.json` instead of relative chains. Inside
`packages/harness/src` a relative import names its `.js` file. Webview
frontends import no `@utils/*` module at runtime: that directory is
host-agnostic, not browser-safe. They get helpers from
`@texra-ai/worldline/schemas` and `@texra-ai/worldline/transcript`.

Two wiring points fail silently: a new VS Code command is registered through
`packages/extension/src/commands.ts`, and a new setting is declared in the
settings catalog by its owner (`packages/harness/AGENTS.md` "Configuration,
storage, and workspace files") and shown in the TeXRA settings view.
`packages/extension/package.json` must not contribute `configuration`.

`.agents/docs/refuted-candidates.json` records refactors investigated and
refused; landing one on new evidence rewrites its entry in the same PR.

## Separation of concerns: VS Code coupling

Core logic must not import `vscode`. Lint enforces it for the harness, app, llm
and desktop sources (`VSCODE_FREE` in `oxlint.config.mts`); both webviews'
frontends are app code. In `packages/extension/src/`, `extension.ts`,
`commands/`, `frontend/`, `common/`, `progressView/` and `settingsView/` may
import it.

- Reach process services (`Secrets`, `FileSystem`, `SetupHost`, …) from the
  Effect context, and per-workspace ones from the `WorkspaceRoots` the caller
  holds. When agnostic code needs a host-only capability, add a typed port
  served by the process runtime.
- Carry the workspace root as data from its holder (`session.roots`,
  `ToolContext.env.roots`, `WorkspaceFs`). There is no ambient fallback.
- Use `meansAbsent` (`packages/harness/src/utils/files/fsEntryExists.ts`) for
  "nothing is there".
- Return errors to the caller; the command or frontend layer shows the message.

## Agent system

A run is one Effect program that appends rows to the run history and continues
from the `RunState` each append returns; resume is the same function over the
same rows. Do not add a flow engine, a cursor, a services bag, or a second
writer of the run history. Every model call goes through
`packages/harness/src/agent/runtime/ModelInvoker.ts`. Start a run with
`session.start(...)` and continue a stored one with `session.resume(...)`; call
`executeAgent` only when you already own the `runId`.

There are no agent files. Every host starts one entry agent
(`packages/texra/src/agent/entryAgent.ts`), and a run's config records its own
`system` text, `tools` and `label`. Programs are script modules started by
name; where one comes from (`programOrigin`: listed, installed or own) decides
what its launch grants it. Installed and own programs are unreviewed code: read
their description and tools from the text and evaluate them only in the script
sandbox. An installed plugin's native module (`harness.mjs`) runs in the
process only once a person trusted it at its digest. Details:
`packages/harness/AGENTS.md`.

**Prompts** (the entry agent's text, plugins' `prompt` sections, templates,
skills, `.github/prompts/`) use general behavioral rubrics: never an
identifiable person's name, writing samples, voice calibration or account
metadata. Public examples are synthetic or licensed with consent; user content,
model output and credentials never become fixtures. Review a prompt change as
the final resolved prompt, with representative behavior checks.

## Effect

Effect is v4; v3 material often differs. Check the installed sources in
`node_modules/effect` instead of guessing.

- **Context.** Prefer `yield*`-ing the services you need. When a context must
  travel, forward it only through `Context.pick(A, B)(ctx)`: re-providing the
  whole fiber context shadows more specific provisions inside. A service with a
  sensible default is a `Context.Reference`; one every caller must provide is a
  `Context.Service`.
- **An Effect that is never run fails silently.** `await effect`, and an Effect
  returned into a `() => void` slot, compile and do nothing. A `runFork` fiber
  that fails prints nothing, so handle its whole error type:
  `Effect.catch((error: OneError) => …)` stops compiling when the channel gains
  an error, `catchTag` does not.
- **Easy to get wrong.** The cleanup `Effect.callback` returns runs only on
  interruption. `Effect.cachedWithTTL` caches failures too. The acquire step of
  `acquireUseRelease` ignores a timeout outside it. `restore(Effect.void)` inside
  `uninterruptibleMask` is where a pending cancel takes effect, not dead code.
- **Serialize async work through Effect**, or `withPerKeyLane` for one at a time
  per key, never a hand-written promise chain. Release resources on success,
  failure and interruption.
- **A failure is a tagged error**, never `unknown` or a plain `Error`. A tool
  fails with `ToolError`; elsewhere use the subsystem's tagged error, or add one
  `Schema.TaggedError` per subsystem, not per call site. Convert a foreign
  rejection in the `catch` of `Effect.try` / `Effect.tryPromise`, with its own
  message and the original as `cause`; the thunk form hides the message.
- **Surface each error once** and let it propagate to that handler.
  `@common/errors/*` classifies; `@utils/errors/errorMessage` narrows `unknown`.
- **Logging** is `Effect.log*` with `withLogChannel`, structured payloads as
  `Effect.annotateLogs({ data })`. Agent flows log through `AgentTrace`.
- Fix `gate:effect` diagnostics in the code; where a rule is wrong for one line,
  use `// @effect-diagnostics-next-line <rule>:off` with the reason.

## Effect Schema Patterns

Schemas are Effect Schema and the single source of truth; do not add Zod.
Normalize external input once at the boundary; downstream code never branches
on format version.

- Derive types with `typeof S.Type` and `typeof S.Encoded`. Use
  `Schema.declare` only for an external SDK type, with a comment saying why.
- Take a schema parameter as `Schema.Codec<T, unknown>` when it decodes unknown
  input, never `Schema.Top`.
- Decode with `decodeUnknownEffect` in Effect code, `decodeUnknownResult` at a
  sync boundary that handles failure, and `decodeUnknownSync` where failure is
  a defect.
- `optional(S)` is absent or `undefined`, `optionalKey(S)` absent only,
  `NullOr(S)` adds `null`. Normalize a database null to `undefined`.
- Structs ignore undeclared keys; refuse them with
  `{ onExcessProperty: 'error' }` at the one site that must.
- An `.annotate({ description })` after `decodeTo` or a default misses the JSON
  Schema; annotate the encoded layer first.

**Defaults are not interchangeable.** `withDecodingDefault` fills an absent
field; `catchDecoding` swallows any decoding failure, including a missing
required field. On security, accounting, lifecycle and persisted data, use a
default only for a documented absent field and let malformed values fail:
`catchDecoding` there turns corruption into permanent data loss once the value
feeds a whole-file write. It is fine on non-authoritative view state.

**Tool input schemas.** An optional field is `Schema.optional(Schema.NullOr(S))`,
because OpenAI-compatible APIs require optional fields to be nullable; test it
with `== null`. Numbers are `Schema.Finite` or `Schema.Int`, never
`Schema.Number`. Union branches and defaults: `packages/harness/AGENTS.md`
"Tool input schemas".

## Design guardrails

Write the fewest lines that do the job, in shapes that keep working as data
grows: content addressing, a version per record kind, projections rebuilt from
history. Build nothing speculative. Trust data from code you control and
validate only at real boundaries.

- **Find the design problem** (Ousterhout, _A Philosophy of Software Design_).
  Aim for the structure you would have designed with the change in mind: deep
  modules, one owner per fact and decision, a general core that takes the app's
  vocabulary as data, complexity pulled down into the module that owns it. When
  a hotspot is too complex, look for the duplicated fact or misplaced owner
  behind it; never split a file mechanically.
- **Flattening abstraction layers.** No method or module that only forwards.
  Inline a wrapper that only creates state, runs a program and interprets
  results. Import from the defining module: no re-export shims, and an index
  file only for a documented public surface.
- **Discouraged factory patterns.** A factory needs multiple callers, real
  logic, class construction or captured context. Grep the caller count before
  adding a shared helper: single-caller extractions are banned. New ports,
  facades and template methods delete what they replace in the same PR.
- **Exports are contracts.** Default to file-local; a new export needs a
  consumer in the same PR.
- **No option for a special case.** When the right value follows from a fact the
  code holds, compute it there and add no knob, flag, mode or override. A table
  column that is constant or derivable is the same mistake, and so is an error
  kind or reason literal that nothing branches on.
- **Silent degradation is a defect.** A fallback that masks a failure logs the
  cause at `warn` and surfaces it, or does not exist. Accepted exceptions: §15
  of `.claude/skills/code-review/references/review-checklist.md`.
- **No shared mutable state.** A module-level object that crosses a module
  boundary is deep-frozen or built fresh. State tests must isolate sits behind
  an injectable, resettable handle.
- **UI anti-patterns.** Never compensate for data-model problems at render time
  (no `Date.now()`, synthetic IDs, DOM existence checks or dedup in renderers);
  fix the data upstream. One home per user action: secondary surfaces show
  read-only status (exceptions: a global default versus a per-item override, or
  one command plus one UI button).

### Plain names and comments

Name things for what they do in ordinary programming English, and write
comments for a reader who has read the code but none of the planning docs.

| Avoid                       | Write instead                                     |
| --------------------------- | ------------------------------------------------- |
| fold (as a noun), folded    | update, apply, rebuild; applied                   |
| park, parked                | wait, waiting, blocked                            |
| settle, settled, settlement | finish, finished, result (name which result)      |
| admit, admission            | accept, start, requires                           |
| arm (of a union or a fold)  | case, branch, handler                             |
| move, grammar, transition   | outcome, handlers, next step                      |
| tombstone, hydration        | deletion marker, initial load                     |
| seam, plane, ledger, spine  | boundary, layer, record, the specific module name |
| refusal (our own rejection) | rejection, error (a model refusing stays refusal) |

Documented API names keep their names, and persisted or wire strings (event
`type` literals, `_tag`s, settings keys, command ids) keep their spelling:
renaming them is a format change. Cite no document in code (`5.2`, "owner
rule"): state the reason. A false comment is a bug; fix it in the commit that
changes the behavior.

## Testing discipline

Tests are a budget, not proof of work. The default for a PR is **zero new
tests**. A refactor adds none; a bug fix gets at most one regression test,
written to fail first; a feature gets E2E coverage ending in a verifiable
artifact. Never write unit tests after the code. Extend existing suites, and
don't ask for tests in review beyond this bar. Full rules:
`src/test-kernel/AGENTS.md`.

## Code style

oxlint and oxfmt check what they can. Beyond them:

- Erasable TypeScript only: an `as const` table with a same-named type instead
  of `enum`; no parameter properties, runtime `namespace` or `import =`. Type
  imports are top-level `import type`.
- Group imports by source under a comment (`// Third-party imports`,
  `// Local imports - component`).
- PascalCase for service singletons, camelCase for function namespaces,
  `UPPER_SNAKE_CASE` for constants. JSDoc on public APIs.
- ES2022 target with the ES2024 library: use the modern form (`.at()`,
  `Object.hasOwn()`, `.toSorted()`, `.findLast()`, `for...of` with `.entries()`)
  and the `node:` prefix. Index loops stay where the index is the point:
  variable-stride token consumers, queues that grow mid-loop, and
  `charCodeAt(i)` hash loops, whose persisted hashes `for...of` would change.

## Docs

`docs/guide/` and a few root docs publish to texra.ai (VitePress). A new file at
the `docs/` root can silently freeze the deploy: check
`docs/.vitepress/publicDocs.js` first. Proposals live under `.agents/docs/`
(`.agents/docs/README.md`). Every repo path cited in guidance must exist
(`npm run gate:docs`). Changelog rules: the `releasing` skill.

## Scheduled audits

Only for a session that a scheduled routine started to review, audit or look
for refactoring: before anything else, read
[`scheduled-audits.md`](.claude/skills/find-simplification/references/scheduled-audits.md)
in full and follow it. It sets the size of the PR, what to continue first and
what to run. Any other session keeps to the change it was asked for and lists
other findings at the end.
