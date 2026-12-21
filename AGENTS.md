# TeXRA repository guide

TeXRA is an AI theorist that helps academics with writing, research, and
document processing using LLMs. It ships as a VS Code extension, an Electron
desktop app, and a terminal CLI (`texra`): three hosts over one host-agnostic
core. This file holds the rules every change needs and what the tree won't tell
you. `CLAUDE.md` only imports it.

Read the nested guide before working in its subtree:

- [`packages/harness/AGENTS.md`](packages/harness/AGENTS.md): config and storage
  access, agent execution, the run loop, event channels, storage format, core
  quality, tool input schemas.
- [`packages/texra/AGENTS.md`](packages/texra/AGENTS.md): the app and its UI
  toolkit.
- [`packages/extension/src/AGENTS.md`](packages/extension/src/AGENTS.md):
  webviews, error surfacing.
- [`src/test-kernel/AGENTS.md`](src/test-kernel/AGENTS.md): the testing budget
  in full, test tiers, fixtures and fakes. Its live-LLM, journeys and E2E rules
  also bind `packages/llm` and `packages/desktop/tests/e2e`.

## Commands

```bash
corepack pnpm install
npm run compile:fast      # build (esbuild + Vite); watch:fast, package:fast, build:fast
npm run typecheck         # builds do NOT type check, see below
npm run gate              # the static CI jobs: lint + invariants, docs, typecheck + format
npm run gate:effect       # Effect diagnostics (the language service): nightly, and on demand
npm run test:watch        # while editing: reruns what a save reaches
npm run test:changed      # before a commit: suites reachable from uncommitted edits
npm run test:pure         # before a push (~5s): the host-free tier
npm test                  # before opening a PR: the full suite
npm run format
npm run lint
pre-commit install        # optional hooks (needs `pip install pre-commit`)
```

**Builds don't type check.** esbuild and Vite only strip types. Run
`npm run typecheck` before committing; this is the most common way a change lands
broken. It runs `tsc` over the root and test configs and each package's own
`typecheck` script at once, the harness's being its full build, which
regenerates `packages/harness/dist/`, followed by a `tsc` pass over
`packages/harness/example/` against those built declarations
(`packages/harness/tsconfig.example.json`). The `packed example` CI job still
installs the packed tarballs and runs the examples.

**CI runs no tests on a pull request.** `.github/workflows/ci.yml` (every
pull request and push) is the static gate plus a compile of the extension.
Every suite (the kernel shards on Linux and Windows, both hosts' e2e, the
packed example, the VSIX package) runs
in `.github/workflows/nightly.yml`, once a night on `main`. A failing night
opens the `nightly-ci` issue, and a scheduled Claude Code task
(`.github/prompts/nightly-fix-prompt.md`) reads it each morning: it opens a
fix PR from a `claude/nightly-fix-*` branch, where every push runs `Nightly`,
and continues until that run is green; a person merges. So `npm test` before a PR is the
only test run your change gets before it lands, and
`gh workflow run Nightly --ref <branch>` runs every suite on a branch whose
risk is a platform or a host.

The pre-commit hook runs oxfmt on the staged paths; when it rewrites a file
the commit stops, and you stage the output and commit again. CI runs
`npm run format:check`.

In a git worktree, run `corepack pnpm install` once, and again after a merge that
changes the lockfile. Run the tools from inside it: oxfmt ignores `.claude/`, so
formatting a worktree under it from the main checkout checks nothing and
reports success. Stage explicit paths; other sessions may share the tree.

Commits use [Conventional Commits](https://www.conventionalcommits.org)
(`fix:`, `feat:`, `docs:`), a present-tense summary under 72 characters. Changes
land on `main` through one PR per change; a `refactor:` / `simplify:` /
`consolidate` / `dedupe` / `extract` PR fills the `## Net elements (R6)` and
`## Consumer counts (R8)` sections of `.github/PULL_REQUEST_TEMPLATE.md`.

Before merging, read every reviewer's inline comments, not only the summaries,
and fix or answer each one; a new push does not start another TeXRA review, the
`re-review` label does. Never dismiss or change someone else's review verdict.
Merge a stack from the bottom without deleting the base branch, which closes the
PR above it, and retarget the next one to `main`.

## TeXRA 1.0 direction

TeXRA 1.0 is the next release generation, developed on `main` with breaking
changes to the application and its stored state (not yet shipped).
`release/0.40` carries focused fixes under the released contracts.

- **Terminology.** Say **project** for the user's working unit (papers, code,
  data, other materials) and **paper** only for an actual scholarly document.
  Rename `paper` identifiers when their interfaces are revised.
- **SQLite is the authoritative store** for persistent application state. Do
  not import or migrate the legacy JSON store, histories, or checkpoints, and
  never delete existing user data: initialize new state beside it. Research
  files stay ordinary files; JSON is fine for configuration, interchange and
  export.
- **Effect-native.** Asynchronous logic is Effect services, layers, scoped
  resources, typed errors and structured concurrency, run only at the host,
  tool and SDK boundaries. Pure computation stays plain TypeScript. Don't
  preserve Promise-based orchestration or add adapters to keep an old internal
  interface.
- **Use the supported stack first.** Effect, SQLite, Node and the host APIs
  already cover concurrency, resource lifetime, retries, streams, storage and
  files; check their actual APIs before writing infrastructure. Preserving an
  old internal interface is not a requirement.

### Compatibility and format retirement

1.0 keeps no compatibility with earlier persisted data, config shapes, agent
YAML fields, or flags. Add no legacy readers, aliases, migrations, dual-format
unions, or compatibility writers; delete existing ones on sight, with their
schemas, fixtures and tests. The only exceptions are formats with consumers
outside TeXRA and wire protocols TeXRA still supports: normalize those once at
the boundary and reject anything else with a clear error. `trace.json` is not
an exception: a document from an older build fails loudly at parse.
`config.json` is additive-only from 1.0: a key may be added, and a released key
keeps its meaning. The session database's format stamp and row versions:
`packages/harness/AGENTS.md` "Storage format".

## Layout

A pnpm workspace in three layers (design:
`.agents/docs/implemented/architecture/2026-10-02-harness-package-split.md`):

- `packages/harness/src` (`@texra-ai/worldline`): the Effect-only harness and SDK
  surface, built and releasable at 0.x. There is no `@texra/core`.
- `packages/texra/src` (`@texra-ai/texra`): the app: TeXRA's plugins, LaTeX,
  the UI kit (`@ui/*`) and the host-side controllers.
- `packages/llm`: model access.
- `packages/extension`, `packages/desktop`, `packages/cli`,
  `packages/trace-viewer`: hosts and apps over them.
- A suite that tests one package lives in that package's `test/`; repo-root
  `src/` holds the suites that compose several packages and the shared
  support (`src/test-kernel/`); `src/README.md` maps the tree.

Use the path aliases in `tsconfig.json` instead of relative chains. Harness
aliases (`@agent/*`, `@platform/*`, `@common/*`, `@utils/*`, …) point into
`packages/harness/src`; `@texra/*` and `@ui/*` point into the app. Inside
`packages/harness/src` (an ESM package) a relative import names its `.js` file.

**The harness boundary is frozen, not open.** The app and hosts reach the
harness only through `@texra-ai/worldline` and its subpaths (`/builtins`,
`/host`, `/node`, `/plugins`, `/schemas`, `/transcript`); a host holds the
`LocalSession` that `Sessions.open` returns. The harness imports nothing from the app,
and harness, app and llm import no host layer. oxlint (`oxlint.config.mts`,
`npm run lint`) also fails:

- a harness alias or a path into `packages/harness/src` anywhere in another
  package, its suites, scripts and tooling included; repo-root `src/test-kernel/`,
  the suites that compose several packages, may reach internals;
- an `Effect.run*` call outside `packages/{extension,desktop,cli}/src/` and
  the runtime entries it names; the SDK's entry files run nothing;
- `new AbortController()` in any package's source;
- in the core, `new Promise`, `.then(`, `!` and an asserted object literal.
  The core is `CORE` in `oxlint.config.mts`: `packages/llm/src`, the
  harness's `agent/`, `effect/`, `platform/`, `tools/`, session and schema
  directories, and its entry files.

Each import or property ban in `oxlint.config.mts` is a named set, listed once
in a zone table with the directories and files where it holds (`except` for
an exemption). The config writes the overrides from those tables, so a new
zone, ban or exemption is one entry. The host-layer, app, harness-internal
and llm alias bans are read from the `tsconfig.json` `paths`, so a new alias needs no lint edit.

`npm run docgen` keeps the core's public-surface reports current
(`packages/harness/AGENTS.md` "Core quality"). The other boundaries (no
`@shared/schemas/<leaf>` import, one owner per fact) are conventions with no mechanical check. `.agents/docs/refuted-candidates.json` records refactors
investigated and refused; landing one on new evidence rewrites its entry in
the same PR. A published name that nothing imports and no published
signature names is deleted (`config/api-reports/` lists each entry's names).
The harness and llm packages publish together, on
their own version, from an `sdk-v` release (`releasing` skill).

Where things go:

- `packages/harness/src/shared/` holds wire contracts and UI-shared message
  types; `@ui` (`packages/texra/src/ui/`) is the rendering toolkit over them.
  Neither takes new `@agent/*` imports. Host-neutral app orchestration goes in
  `packages/texra/src/controllers/` (the session bridge in its `session/`); a
  host's own request handling sits beside the view it serves
  (`packages/extension/src/progressView/extensionHostRequests.ts`,
  `packages/desktop/src/main/desktopHostRequests.ts`).
- `packages/harness/src/utils/` is host-agnostic, **not** browser-safe. The
  webview frontends import no `@utils/*` module at runtime; they get path,
  error, text and escaping helpers from `@texra-ai/worldline/schemas` and the
  transcript helpers from `@texra-ai/worldline/transcript`.
- `AppSignals` (`packages/harness/src/platform/appSignals.ts`) carries only
  app-lifecycle signals (auth, subscriptions, credentials, workspace-file
  writes), not run or session progress.
- The extension's webview HTML provider is in
  `packages/extension/src/common/webview/`, not in the harness.
- The transcript row model is `packages/harness/src/shared/transcript/`
  (`@shared/transcript`).

Two wiring points fail silently: a new VS Code command is registered through
`packages/extension/src/commands.ts`, and a new setting is declared in the
settings catalog by its owner (`packages/harness/AGENTS.md` "Configuration,
storage, and workspace files") and shown in the native TeXRA settings view.
`packages/extension/package.json` must not contribute `configuration`
(`scripts/sync-package-contributes.mjs` throws).

## Separation of concerns: VS Code coupling

Core logic must not import `vscode`. Check this first on any diff.

**VS Code-free zones:** the harness, app, llm and desktop sources;
`VSCODE_FREE` in `oxlint.config.mts` lists the directories, and lint enforces
it. Both webviews' frontends are app code (`packages/texra/src/ui/progress/`,
`packages/texra/src/ui/settings/`).

**VS Code-allowed:** `packages/extension/src/extension.ts` (builds its runtime
over `processLayer()` once), `packages/extension/src/commands/`,
`packages/extension/src/frontend/` (the extension-host frontend, not a webview),
`packages/extension/src/common/` (not the harness's `common/`), and the view
providers in `packages/extension/src/progressView/` and
`packages/extension/src/settingsView/`.

- Reach process services (`AppState`, `Secrets`, `GlobalValues`,
  `FileSystem`, `SetupHost`, …) from the Effect context the process
  runtime serves, and per-workspace ones from the `WorkspaceRoots` the caller
  holds. When agnostic code needs a host-only capability, add a typed port
  served by that runtime, not an import or a field on a `Platform` object.
- Use the Effect `FileSystem` (`stat(...).type`), not `vscode.FileType`, and
  `meansAbsent` (`packages/harness/src/utils/files/fsEntryExists.ts`, the one
  reading of "nothing is there"), not `vscode.FileSystemError`.
- Return errors to the caller; the command or frontend layer shows the message.
- Carry the workspace root as data from its holder (a run's `session.roots`, a
  tool's `ToolContext.env.roots`, the `WorkspaceFs` service), never
  `vscode.workspace.workspaceFolders`. There is no ambient fallback.

## Agent system

The harness's `packages/harness/src/agent/` holds the runtime; the tool
contract is `packages/harness/src/tools/core/`. A run is one Effect program
(`runtime/loop/runLoop.ts`) that appends rows to the run history and continues
from the `RunState` each append returns; resume is the same function over the
same rows. There is no flow engine: do not add a node, a cursor, a services
bag, or a second writer of the run history. Every model call goes through
`runtime/ModelInvoker.ts` and the `packages/llm` `Model` bound by
`runtime/modelAccess/ModelAccess.ts`. A turn retries in `ModelInvoker.invoke`,
in memory, a call off the rows in `runtime/run/modelCall.ts`
(`packages/harness/AGENTS.md` "Run loop architecture").

Hosts and the app start a run with `session.start(...)` and continue a
stored one with `session.resume(runId, ...)` on the `LocalSession`
(`packages/harness/src/effect/sessions.ts`); everything else goes through
`session.request`. Inside the harness, `session.start` mints the `runId` and
runs `rootRun` (the `task` tool starts a root run the same way); call
`executeAgent` only when you already own the `runId`. Run-loop rules, write
points, and the event and card channels: `packages/harness/AGENTS.md`.

Every host starts one agent, the entry agent: an app constant
(`packages/texra/src/agent/entryAgent.ts`: its base text and the tools it
declares). There are no agent files: a chat run's config records its own
`system` text, `tools` and display `label`, and a `subagent` call writes its
child's the same way (an installed plugin's agent, `<plugin>:<name>`, is read
into the child's config at the call). Each plugin says what its tools are for
in its `prompt` section. A plugin registers
programs (`Plugin.programs`): script modules started by name, each a run
opened on `script.kind: 'program'`. The `theory` plugin's programs are in
`packages/texra/src/tools/theory/programs.ts`. An installed plugin carries
programs as `programs/<name>.js`, started as `<plugin>:<name>`; the file is
third-party code, so its description and tools are read from its text
(`packages/harness/src/common/plugins/pluginPrograms.ts`) and it is evaluated
only in the script sandbox. An agent writes its own with its file tools as
`programs/<name>.js` in the project's memory folder, started as `own:<name>` from its next step
(`packages/harness/src/agent/memory/ownPrograms.ts`); nobody reviews one, so
what it starts is asked about as a model's script's is. Where a program
comes from (`programOrigin`: listed, installed or own) decides what its
launch grants it.
An installed plugin may also carry native code,
`harness.mjs` (`packages/harness/src/common/plugins/nativeEntry.ts`): once
trusted at its digest it runs in the process and returns a `Plugin`, which
loads once per process, when the plugin table is first read
(`packages/harness/src/tools/nativePlugins.ts`), its tools gated by the host
as an MCP server's are. The table is the listed plugins and the native ones
loaded then; trusting, enabling, disabling or editing a native plugin later
takes effect at the next process start.

**Prompts** (the entry agent's text, plugins' `prompt` sections and agents,
templates, skills, `.github/prompts/`) use general behavioral rubrics: never an identifiable
person's name, writing samples, voice calibration, or account metadata. Public
examples are synthetic or licensed with consent; user content, model output and
credentials never become fixtures. Review a prompt change as the final resolved
prompt with representative behavior checks.

## Effect

Effect is v4; v3 material often differs. Check the installed sources and types
in `node_modules/effect` instead of guessing a pattern.

- **Forward a captured context only through `Context.pick`.**
  `Effect.context<T>()` returns the whole fiber context; re-providing it
  shadows every more specific provision inside. Prefer `yield*`-ing the
  services you need; when a context must travel, `Context.pick(A, B)(ctx)`
  (`tools/liveTools.ts`).
- **A service with a sensible default is a `Context.Reference`**, never a
  hand-provided null (`LaunchKeys`, `ChildRunBudget`, `CommandDirs`).
  A service every caller must provide stays a `Context.Service` (`RunCall`).
- **An Effect that is never run fails silently.** `await effect`, and an Effect
  returned into a `() => void` slot, compile and do nothing. A fiber started
  with `runFork` that fails or dies prints nothing, so handle its whole error
  type: `Effect.catch((error: OneError) => …)` stops compiling when the channel
  gains an error, `catchTag` does not.
- **Four behaviors that surprise.** The cleanup `Effect.callback` returns runs
  only on interruption, not after a normal resume. `Effect.cachedWithTTL` also
  caches a failure. The acquire step of `acquireUseRelease` is uninterruptible,
  so a timeout outside it does not stop it. `restore(Effect.void)` inside
  `uninterruptibleMask` is the point where a pending cancel takes effect, not
  dead code.
- **Serialize async work through Effect** (concurrency primitives, or
  `withPerKeyLane` in `packages/harness/src/utils/core/perKeyQueue.ts` for one
  at a time per key), never a hand-written promise chain. Release resources on
  success, failure and interruption.
- **A failure is a tagged error, never `unknown` and never a plain `Error`.**
  An untagged `Error` merges with every other one in the channel, so no
  caller can recover it with `Effect.catchTag`. Inside a tool, fail with
  `ToolError`; elsewhere use the tagged error the subsystem already has, or
  add one `Schema.TaggedError` for the subsystem (`message`, and
  `cause: Schema.optional(Schema.Defect())`), never one per call site: a
  kind nothing branches on is still only a message. Only
  the declared type of a port whose hosts fail differently stays `Error`; its
  implementations still raise tagged errors. Turn a foreign rejection into
  the tagged error in the `catch` of `Effect.try` / `Effect.tryPromise`
  (its own message, `ensureError(cause).message`, and the original as
  `cause`), never a
  `(e) => e` pass-through and never the thunk form `Effect.try(() => …)` /
  `Effect.tryPromise(() => …)`, whose `UnknownError` hides the message.
  `yield*` a tagged error directly; `Effect.fail` is for outside a generator.
- **Errors**: surface each once and let it propagate to that handler.
  `@common/errors/*` classifies (`classifyAgentError`, the `sdkError/` leaves,
  `errorPredicates`; no barrel); `@utils/errors/errorMessage` narrows `unknown`
  (`toErrorMessage`, `ensureError`, `formatError`) and is browser-safe.
- **The language service is a nightly gate.** `npm run gate:effect` runs
  `@effect/language-service` over every source project and the test suites
  (`tsconfig.test-kernel.json`) and fails on any diagnostic, the ones the
  editor plugin shows. It is slow, so it runs in `nightly.yml`, not on each
  pull request; run it yourself when a change is Effect-heavy. Fix the code;
  where a rule is wrong for one line,
  exempt that line with
  `// @effect-diagnostics-next-line <rule>:off` and the reason.
- **Logging**: `Effect.log*` with `withLogChannel` (`@logger/effectLog`), and
  structured payloads as `Effect.annotateLogs({ data })` so the progress view
  renders them. Agent flows log through `AgentTrace` (`@agent/trace`); only a
  fiberless publication point writes `writeLogEntry` (`@logger/logSink`).

## Effect Schema Patterns

Schemas are Effect Schema (`import { Schema } from 'effect'`) and the single
source of truth; do not add Zod for any shape. Normalize external input once at the boundary; downstream code never
branches on format version.

- Derive types: `typeof S.Type` (decoded), `typeof S.Encoded` (stored or wire).
  Compose with `S.mapFields(Struct.assign/pick/omit)` or `...S.fields`. A union
  is `Schema.Union([...])` of literal-discriminated structs; `Schema.TaggedUnion`
  for `_tag`. `Schema.declare<T>(guard)` only for an external SDK type, with a
  comment saying why.
- Pass a schema as `Schema.Codec<T, unknown>` when it decodes unknown input,
  `Schema.Codec<T>` only when both forms match, or `<S extends Schema.Top>`
  when the caller's type is wanted back; never `Schema.Top` for something a
  caller decodes with.
- Decode with `Schema.decodeUnknownEffect` in Effect code,
  `decodeUnknownResult` at a sync boundary that handles failure,
  `decodeUnknownSync` where failure is a defect. The error `message` is the
  rendered issue tree.
- Checks are `.check(...)`: `Schema.isMinLength(n)`, `isPattern(re)`,
  `isBetween({ minimum, maximum })`, `isUUID()`, …; a custom one is
  `Schema.makeFilter(predicate, { message })` (wrap a predicate with optional
  parameters: `(v) => pred(v)`). A literal subset is `Lit.pick([...])`; JSON is
  `Schema.JsonObject` / `Schema.Json`.
- `Schema.optional(S)` is absent or `undefined`, `optionalKey(S)` absent only,
  `NullOr(S)` adds `null`. Accept a database null with
  `Schema.optional(Schema.NullOr(S))` and normalize to `undefined`.
- Structs ignore undeclared keys. Refuse them with
  `{ onExcessProperty: 'error' }` at the one site that must; keep them with
  `Schema.StructWithRest`.
- Transformations: `S.pipe(Schema.decodeTo(Target, { decode, encode }))` with
  `SchemaGetter.transform` (present values), `transformOptional` (fills an
  absent key) or `transformEffect` (can fail with
  `SchemaIssue.InvalidValue`). Decode-only (`SchemaGetter.forbidden` encode) is
  allowed only at a provider boundary. An `.annotate({ description })` after
  `decodeTo` or a default lands on the decoded side and misses the JSON Schema;
  annotate the encoded layer first.
- Errors are `Schema.TaggedError` with schema fields (`cause: Schema.Defect()`).

**Defaults are not interchangeable.** `withDecodingDefault` substitutes for an
absent field before decoding, `withDecodingDefaultType` fills it with a decoded
value, and `catchDecoding` swallows any decoding failure, including a missing
required field. On security, accounting, lifecycle and persisted data, use a
default only for a documented absent field and let malformed values fail:
`catchDecoding` there turns corruption into a silent default, and permanent data
loss once that value feeds a whole-file write. It is fine on non-authoritative
view state.

**Tool input schemas.** An optional field is `Schema.optional(Schema.NullOr(S))`,
not `Schema.optional(S)`: OpenAI-compatible APIs (DeepSeek, Kimi, …) require
optional fields to be nullable. Test with `== null`, coalesce with
`?? undefined`. Numbers are `Schema.Finite` or `Schema.Int`, never
`Schema.Number` (its JSON Schema admits `"NaN"` and drops checks). The model's
JSON Schema comes from `packages/harness/src/tools/core/toolSchema.ts`.
Decode with `{ errors: 'all' }`. Union branches and defaults:
`packages/harness/AGENTS.md` "Tool input schemas".

## Design guardrails

- **Modern, scalable, not over-engineered.** Use what SQLite and
  Effect provide instead of a hand-written version. Prefer shapes that keep
  working as data grows: content addressing, a version per record kind,
  projections rebuilt from history, one owner per fact. Then write the fewest
  lines that do the job; build nothing speculative. Trust data from code you
  control and validate only at real boundaries.
- **Find the design problem** (Ousterhout, _A Philosophy of Software Design_).
  Reduce change amplification, cognitive load and unknown unknowns before
  adding features, and aim for the structure you would have designed with the
  change in mind. Deep modules: a small interface over much behavior, with
  each entry exporting what its consumer writes against (the API reports
  show it). Different layer, different abstraction: no method or module that
  only forwards. Those rules hold in every package, not only the core. One
  owner per fact and decision; a general core that takes
  the app's vocabulary as data; complexity pulled down into the module that
  owns it; errors defined out of existence by the shape of an operation, never
  by hiding one; two designs compared before choosing. When a hotspot is too
  complex, look for the data structure, duplicated fact or misplaced owner
  behind it; never split a file mechanically. In review, name the red flag a
  change removes or adds: shallow module, information leakage, temporal
  decomposition, overexposure, pass-through, repetition, special and general
  code mixed, conjoined methods, a comment that restates the code, a vague
  name, non-obvious code.
- **Flattening abstraction layers.** Entry points run the loop program
  directly. Inline a wrapper that only creates state, runs a program and
  interprets results. Import from the defining module; leave no re-export
  shims. No convenience barrels: an index file exists only for a documented
  public surface.
- **Discouraged factory patterns.** A factory needs multiple callers, real
  logic, class construction, or captured context; inline a `buildX` called only
  from `createX` and replace an identity factory with a literal. Grep the
  caller count before adding a shared helper: single-caller extractions are
  banned (narrowing an export surface to one entry point is not one). New
  ports, facades and template methods delete what they replace in the same PR.
- **Exports are contracts.** Default to file-local; a new export needs a
  consumer in the same PR.
- **No option for a special case.** An option is a decision the code refused
  to make. When the right value follows from a fact the code holds (a model's
  capabilities, a credential kind, what a launch names), compute it there and
  add no knob, flag, mode or per-call override. When a special path is a
  subset of the general one, run the general one. A declarative table is still
  an option: a column that is constant or derivable across its rows is a
  special case written as data, and is deleted the same way. Several keys for
  one decision have one owner. The same holds for an error kind, a reason
  literal or a stop cause nothing branches on: it is a message, not a kind.
- **Silent degradation is a defect.** A fallback that masks a failure logs the
  cause at `warn` and surfaces it, or does not exist. `catch {}`, `??` over a
  failed read, `catchDecoding` on persisted data and a `default: return` that
  drops an unknown event all hide bugs. Accepted exceptions: §15 of
  `.claude/skills/code-review/references/review-checklist.md`.
- **No shared mutable state.** A module-level object that is returned or
  crosses a module boundary is deep-frozen or built fresh by a factory. State
  tests must isolate sits behind an injectable, resettable handle. Register
  something globally only when an external surface references it.
- **UI anti-patterns.** Never compensate for data-model problems at render
  time (no `Date.now()`, synthetic IDs, DOM existence checks or dedup in
  renderers); fix the data upstream. One home per user action: secondary
  surfaces show read-only status, not a second control (exceptions: a global
  default versus a per-item override, or one command plus one UI button).
  Use semantic HTML (`h2`, `label`, `button`); add no `aria-*` attributes or
  screen-reader-only markup.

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

Documented API names (`withPerKeyLane`, `SessionEvents`) keep their names, and
persisted or wire strings (row and event `type` literals, `_tag`s, settings
keys, command ids) keep their spelling: renaming them is a format change. Grep a
word before giving it a new meaning. No document citations in code (`5.2`,
`D5`, "ruled", "owner rule"): state the reason. A false comment is a bug; fix
it in the commit that changes the behavior.

## Testing discipline

Tests are a budget, not proof of work: internal interfaces here break often by
design, and a test pinned to one is merge friction. The default for a PR is
**zero new tests**. A refactor adds none; a bug fix gets at most one regression
test, written to fail first; a feature gets E2E coverage ending in a verifiable
artifact. Never write unit tests after the code: an isolated test starts from a
written list of failure modes. Extend existing suites, and don't ask for tests
in review beyond this bar. Full rules: `src/test-kernel/AGENTS.md`.

## Code style

oxlint (`oxlint.config.mts`) and oxfmt (`.oxfmtrc.json`) check what they can. Beyond them:

- Erasable TypeScript only: `erasableSyntaxOnly` (root and llm `tsconfig.json`)
  refuses syntax type stripping cannot run. No `enum` (an `as const` table with
  a same-named `(typeof X)[keyof typeof X]` type), no parameter properties
  (declare the field, assign it in the constructor), no runtime `namespace`, no
  `import =`. Type imports are top-level `import type`, never `import('pkg').T`.
- Group imports by source, each block under a comment
  (`// Third-party imports`, `// Local imports - component`).
- PascalCase for service singletons (`SessionEvents`, `ModelInvoker`),
  camelCase for function namespaces (`latexCommands`), `UPPER_SNAKE_CASE` for
  constants. JSDoc on public APIs.
- The target is ES2022 with the ES2024 library. Use `.at()`, `Object.hasOwn()`,
  `.flatMap()`, `.replaceAll()`, `.toSorted()` / `.toReversed()` /
  `.findLast()` (spread a Set or Map first), `.slice()` over `.substring()`,
  `for...of` with `.entries()`, `Number.parseInt(v, 10)`, the `node:` prefix,
  `node:timers/promises` for sleeps, and `?? false` over `|| false`. Index
  loops stay where the index is the point: variable-stride token consumers,
  queues that grow mid-loop, and `charCodeAt(i)` hash loops (`for...of` walks
  code points and would change persisted hashes).

## Docs

`docs/guide/` and a few root docs publish to texra.ai (VitePress); internal
directories are excluded by `docs/.vitepress/publicDocs.js`. A new file at the
`docs/` root can silently freeze the deploy: check that allowlist and
`docs/scripts/check-root-docs.mjs` first. PRDs and proposals live under
`.agents/docs/` (`.agents/docs/README.md`). Every repo path cited in guidance
must exist (`npm run gate:docs`). Changelog rules: the `releasing`
skill.

## Scheduled audits

A session a scheduled routine starts to review, audit or look for refactoring
ends in a PR, not a report and not a question, even when the routine's prompt
only asks for findings or suggestions. The prompt says what to look for; this
section says what to do with it.

- **Size the PR like the work on `main`.** A `refactor:` or `simplify:` PR
  here typically changes 400 to 650 lines across 20 to 30 files, and a quarter
  of them change more than 800; a scheduled run that lands 30 to 100 lines has
  fixed one instance and stopped. A finding is an instance of a design
  problem. Name the problem (a fact with two owners, a rule decided per host,
  a hand-written version of what Effect, SQLite or Node provides, a layer that
  only forwards), fix every instance of it across the packages, and delete
  what the fix makes unnecessary: callers, options, tests that pin the old
  shape, comments and docs. Batch related findings under one theme, as #14790
  (four plugins, one structure each) and #14896 (five findings, one owner per
  run fact) do. A diff under about 200 changed lines means the run is not
  finished: widen the theme or take the next finding.
- **Fix the cause, not the symptom.** Before 1.0 a stored format, a public
  name or a behavior may change when that is the simpler design. Such a change
  gets its own commit and a line under "Needs your eye" at the top of the PR
  body, so it can be dropped.
- **Continue open work before finding new work.** The dated notes under
  `.agents/docs/proposed/` list findings and their order; an unimplemented one
  outranks a new small find. So do the unfinished findings that recent PR
  bodies list and the audit notes earlier runs left on unmerged `claude/*`
  branches.
- Skip what is already done or refused: open PRs, PRs merged in the last two
  weeks, and `.agents/docs/refuted-candidates.json`. Several audits run the
  same morning, so list open PRs again before pushing.
- One commit per finding on the session's branch, in one PR against `main`
  titled for the theme. This is the one exception to one PR per change.
- Run `npm run gate` and `npm run test:changed` before pushing, and say in the
  PR body what ran. Subscribe to the PR, fix CI and answer review until it is
  ready to merge. The routine's prompt says whether the run merges its own
  PR; when it is silent, the owner merges.
- A finding too large for the run, or one that needs a design decision first,
  becomes a dated note under `.agents/docs/proposed/simplification/` in the
  same PR, beside whatever first step stands alone. A PR that holds only
  notes is not the result of a run.
- When nothing survives verification, say so in two lines and open nothing.

## Skills

- **code-review**: `/review` and any review of this repo; always include a
  `Verified` section.
- **find-simplification**: deletion and collapse candidates, implemented when
  they fit a reviewable diff and otherwise recorded as dated proposals or
  tech-debt issues.
- **texra-cli**: the Ink TUI, transcript rendering, headless output, CLI flags
  and help.
- **releasing**: changelog, tags, GitHub Releases, desktop installers, npm
  packages.
