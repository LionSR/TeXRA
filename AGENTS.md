# TeXRA repository guide

TeXRA is a workspace for theoretical research. It ships as a desktop app
(Electron), a VS Code extension and a terminal CLI (`texra`): three hosts over
one host-agnostic core. How to describe it in copy: `docs/README.md`.

This file holds only what is particular to this repository. Leave out what a
good engineer, a linter or the code already says. `CLAUDE.md` only imports it.

Read the nested guide before working in its subtree:
[`packages/harness/AGENTS.md`](packages/harness/AGENTS.md) (settings, storage,
run loop, events, tool schemas),
[`packages/texra/AGENTS.md`](packages/texra/AGENTS.md) (the app and its UI),
[`packages/extension/src/AGENTS.md`](packages/extension/src/AGENTS.md) (webviews,
error surfacing) and
[`src/test-kernel/AGENTS.md`](src/test-kernel/AGENTS.md) (tests, including the
live-LLM, journey and E2E suites elsewhere).

## Commands

```bash
corepack pnpm install     # also first in every new git worktree
npm run compile:fast      # build; it strips types and does NOT check them
npm run typecheck
npm run test:changed      # suites reachable from uncommitted edits
npm run gate              # lint, invariants, docs, typecheck, format
npm test                  # the full suite
npm run format
npm run gate:effect       # Effect diagnostics, for an Effect-heavy change
```

- **Check a change once.** While working, run the suites you touched. When it is
  finished, run `npm run gate` and `npm test` once each. A docs-only change needs
  only `npm run gate:docs` and `npm run format:check`. After a fix, rerun what
  failed. Check further where a mistake is expensive: stored formats,
  credentials, run-history writes, a release.
- **CI runs no tests on a pull request**, so your `npm test` is the only run
  before a change lands. Every suite runs nightly on `main`;
  `gh workflow run Nightly --ref <branch>` runs them on a branch.
- Commits use Conventional Commits, under 72 characters, one PR per change.
- Run the tools from inside a worktree: oxfmt ignores `.claude/`, so formatting
  one from the main checkout checks nothing and reports success. Other sessions
  may share a tree, so stage explicit paths.
- Before merging, answer every reviewer's inline comments. A push does not start
  another TeXRA review; the `re-review` label does. Never dismiss someone else's
  review. Merge a stack from the bottom
  and keep each base branch until the PR above it targets `main`.

## TeXRA 1.0 direction

1.0 is developed on `main` and has not shipped. `release/0.40` takes focused
fixes under the released contracts.

- Say **project** for the user's working unit and **paper** only for a paper.
- SQLite is the authority for application state. Research files stay ordinary
  files; JSON is for configuration, interchange and export.
- Asynchronous logic is Effect. Pure computation stays plain TypeScript.

### Compatibility and format retirement

1.0 reads no earlier persisted data, config shape or flag. Add no legacy reader,
alias, migration or adapter, and delete existing ones on sight with their tests.
Never delete existing user data: start new state beside it.

The exceptions are formats with consumers outside TeXRA and wire protocols it
still supports: normalize those once at the boundary. `trace.json` is not one.
`config.json` is additive-only from 1.0.

## Layout

- `packages/harness/src` (`@texra-ai/worldline`): the harness and its SDK.
- `packages/texra/src` (`@texra-ai/texra`): the app: plugins, LaTeX, the UI kit
  (`@ui/*`), host-neutral orchestration (`controllers/`).
- `packages/llm`: model access.
- `packages/{extension,desktop,cli,trace-viewer}`: hosts and apps over them.
- A suite for one package lives in its `test/`; `src/` holds the suites that
  compose several. Directory map: `src/README.md`.

**The harness boundary is frozen.** The app and hosts reach the harness only
through `@texra-ai/worldline` and its subpaths. The harness imports nothing from
the app, and harness, app and llm import no host. Lint enforces this; the zones
and bans are tables in `oxlint.config.mts`.

Use the aliases in `tsconfig.json`. Inside `packages/harness/src` a relative
import names its `.js` file. Webview frontends import no `@utils/*` at runtime:
it is host-agnostic, not browser-safe. They use `@texra-ai/worldline/schemas` and
`/transcript`.

Two wiring points fail silently: a VS Code command is registered through
`packages/extension/src/commands.ts`, and a setting is declared in the settings
catalog by its owner and shown in the settings view.
`packages/extension/package.json` must not contribute `configuration`.

Before a refactor, search `.agents/docs/refuted-candidates.md` for its symbols
and check the rulings ledger that `.agents/docs/INDEX.md` names. Landing a
refused one on new evidence rewrites its entry in the same PR.

## Separation of concerns: VS Code coupling

Core logic must not import `vscode` (`VSCODE_FREE` in `oxlint.config.mts`). In
`packages/extension/src/`, only `extension.ts`, `commands/`, `frontend/`,
`common/`, `progressView/` and `settingsView/` may.

- Take process services from the Effect context and per-workspace ones from the
  `WorkspaceRoots` the caller holds. A host-only capability is a typed port.
- Carry the workspace root as data (`session.roots`, `ToolContext.env.roots`).
  There is no ambient fallback.
- Use `meansAbsent` (`packages/harness/src/utils/files/fsEntryExists.ts`) for
  "nothing is there".

## Agent system

A run is one Effect program that appends rows and continues from the `RunState`
each append returns; resume is the same function over the same rows. Add no flow
engine, cursor, services bag or second writer. Every model call goes through
`packages/harness/src/agent/runtime/ModelInvoker.ts`.

There are no agent files. Every host starts one entry agent
(`packages/texra/src/agent/entryAgent.ts`), and a run's config records its own
`system`, `tools` and `label`. Programs are script modules started by name.
Installed and own programs are unreviewed code: evaluate them only in the script
sandbox. A plugin's native module (`harness.mjs`) runs in the process once the plugin is
installed and on; nothing asks first, and a project folder never turns one on.

**Prompts** use general behavioral rubrics: never an identifiable person's name,
writing samples, voice or account metadata. User content, model output and
credentials never become fixtures. Review a prompt change as the final resolved
prompt, with behavior checks.

## Effect

Effect is v4; v3 material often differs. Check `node_modules/effect`.

- **An Effect that is never run fails silently.** `await effect`, and an Effect
  returned into a `() => void` slot, compile and do nothing. A failing `runFork`
  prints nothing: handle its whole error type with
  `Effect.catch((error: OneError) => …)`, not `catchTag`.
- **Forward a context only through `Context.pick(A, B)(ctx)`.** The whole fiber
  context shadows more specific provisions inside.
- **Easy to get wrong.** The cleanup `Effect.callback` returns runs only on
  interruption. `Effect.cachedWithTTL` caches failures too. The acquire step of
  `acquireUseRelease` ignores a timeout outside it. `restore(Effect.void)` inside
  `uninterruptibleMask` is where a pending cancel takes effect, not dead code.
- **A service's layer is `static layer` on its class** when the class's module
  builds it, a function when it takes arguments or each build needs a new one.
  A port built elsewhere (declared in `shared/` or another package:
  `databaseLayer`, `usageLogLayer`) or a graph of several services
  (`sessionGraphLayer`) gets a module function named for what it builds.
- **Serialize through Effect or `withPerKeyLane`**, never a promise chain.
- **A failure is a tagged error**, one `Schema.TaggedError` per subsystem; a tool
  fails with `ToolError`. Convert a foreign rejection in the `catch` of
  `Effect.tryPromise`, with its own message and the original as `cause`.
- **Log** with `Effect.log*` and `withLogChannel`, payloads in
  `Effect.annotateLogs({ data })`. Agent flows log through `AgentTrace`.
- Silence a `gate:effect` rule only for one line, with the reason:
  `// @effect-diagnostics-next-line <rule>:off`.

## Effect Schema Patterns

Schemas are Effect Schema and the single source of truth; no Zod.

- `Schema.declare` is only for an external SDK type, with a comment.
- A schema parameter that decodes unknown input is `Schema.Codec<T, unknown>`,
  never `Schema.Top`.
- `decodeUnknownSync` is only for input whose failure is a defect.
- Structs ignore undeclared keys; refuse them with
  `{ onExcessProperty: 'error' }` at the one site that must.
- `.annotate({ description })` after `decodeTo` or a default misses the JSON
  Schema; annotate the encoded layer first.
- **Defaults are not interchangeable.** `withDecodingDefault` fills an absent
  field; `catchDecoding` swallows any failure. On security, accounting,
  lifecycle and persisted data, `catchDecoding` turns corruption into permanent
  loss once the value feeds a whole-file write.
- **Tool input:** an optional field is `Schema.optional(Schema.NullOr(S))`,
  tested with `== null`, because OpenAI-compatible APIs need it nullable. Numbers
  are `Schema.Finite` or `Schema.Int`. The rest is in
  `packages/harness/AGENTS.md` "Tool input schemas".

## Design guardrails

The mistakes made here most often:

- **Splitting a hotspot mechanically.** Look for the duplicated fact or misplaced
  owner behind it.
- **Storing what can be derived**, an option whose value the code already knows,
  or an error kind nothing branches on.
- **Flattening abstraction layers.** No method or module that only forwards, no
  re-export shim, and an index file only for a documented public surface.
- **Discouraged factory patterns.** Grep the caller count: single-caller
  extractions are banned. A new port or facade deletes what it replaces in the
  same PR.
- **Exports are contracts.** A new one needs a consumer in the same PR.
- **Silent degradation is a defect.** A fallback that masks a failure logs the
  cause at `warn` and surfaces it, or does not exist. Accepted exceptions: §15 of
  `.claude/skills/code-review/references/review-checklist.md`.
- **No shared mutable state.** A module-level object that crosses a module
  boundary is deep-frozen or built fresh.
- **UI anti-patterns.** Never repair data at render time (no `Date.now()`,
  synthetic ids or dedup in renderers). One home per user action; other surfaces
  show read-only status.

### Plain names and comments

Write for a reader who knows none of the planning docs.

| Avoid                           | Write instead                              |
| ------------------------------- | ------------------------------------------ |
| fold, folded                    | update, apply, rebuild; applied            |
| park, parked                    | wait, waiting, blocked                     |
| settle, settlement              | finish, result (name which)                |
| admit, admission                | accept, start, requires                    |
| arm (of a union), move, grammar | case, outcome, handlers                    |
| tombstone, hydration            | deletion marker, initial load              |
| seam, plane, ledger, spine      | boundary, layer, record, the module's name |
| refusal (our own rejection)     | rejection, error                           |

Persisted and wire strings keep their spelling: renaming one is a format change.
Cite no document in code; state the reason. A false comment is a bug.

## Testing discipline

The default for a PR is **zero new tests**. A refactor adds none; a bug fix gets
at most one, written to fail first; a feature gets E2E coverage ending in a
verifiable artifact. Never write unit tests after the code, and don't ask for
them in review. Rules: `src/test-kernel/AGENTS.md`.

## Code style

oxlint and oxfmt check what they can. Beyond them:

- Erasable TypeScript only: an `as const` table with a same-named type instead of
  `enum`; no parameter properties or runtime `namespace`.
- Group imports by source under a comment (`// Third-party imports`).
- PascalCase for service singletons, camelCase for function namespaces.
- Use ES2024 library forms (`.toSorted()`, `.findLast()`, `for...of` with
  `.entries()`). Index loops stay for variable strides, queues that grow, and
  `charCodeAt(i)` hash loops, whose persisted hashes would change.

## Docs

`docs/guide/` and the root docs that `docs/.vitepress/publicDocs.js` lists
publish to texra.ai.
Design notes: `.agents/docs/README.md`. Changelog rules: the `releasing` skill.

## Scheduled audits

Only a session that a scheduled routine started to review, audit or look for
refactoring reads
[`scheduled-audits.md`](.claude/skills/find-simplification/references/scheduled-audits.md)
first and follows it. Any other session keeps to the change it was asked for and
lists other findings at the end.
