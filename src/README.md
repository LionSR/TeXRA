# Source map

Where code lives across the workspace packages. Conventions, the package
layers and the boundary rules are in the root [`AGENTS.md`](../AGENTS.md)
("Layout"); this file is the directory map. Facts that live in code (the
VS Code-free zone list, lint rules) are canonical there, not here.

Repo-root `src/` holds only `src/test-kernel/`: the suites that compose
several packages (a suite whose imports, or a support module it runs over,
such as `support/texraApp.ts`, reach more than one package) and the shared
test support (`support/`, `fixtures/`, the helpers beside the suites). A suite
that tests one package lives in that package's `test/`, under the same tier
directory name. `src/test-kernel/` may import or mock extension, desktop and
CLI surfaces, and ships in nothing.

## The harness: `packages/harness/src` (`@texra-ai/worldline`)

| Directory      | What it is                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent/`       | The run loop and run services (`runtime/`), prompts, traces, storage. Start with [`agent/runtime/README.md`](../packages/harness/src/agent/runtime/README.md) |
| `effect/`      | The SDK boundary: `processLayer`, `Sessions` and the typed session reads hosts hold                                                                           |
| `controllers/` | The session layer the hosts and the app call into instead of driving `agent/` directly                                                                        |
| `tools/`       | What a tool and a plugin are: the tool contract and schemas, the plugin table, the process's catalog, MCP and native plugins                                  |
| `builtins/`    | The harness's own tools: bash and files, web, executions, delegation, codemode                                                                                |
| `shared/`      | Wire contracts and message types (Effect schemas) and the host-neutral logic over them, including the transcript row model (`shared/transcript/`)             |
| `platform/`    | Host port contracts (config, state, lifecycle, agent directories, secrets, workspace roots) and the process services, `AppSignals` among them                 |
| `model/`       | Binding a run's model choice to the session's settings: route facts, picker options, reasoning levels. The catalog, routes and sign-in are `packages/llm`     |
| `common/`      | Cross-cutting logic that is not a wire contract, notably `common/errors/`                                                                                     |
| `utils/`       | Host-agnostic leaf helpers; not browser-safe unless in a browser entry's closure                                                                              |
| `skills/`      | Skill schema and loading                                                                                                                                      |
| `logger/`      | Channel-keyed logging                                                                                                                                         |
| `types/`       | Ambient declarations for untyped third-party packages                                                                                                         |

## The app: `packages/texra/src` (`@texra-ai/texra`)

| Directory       | What it is                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tools/`        | TeXRA's plugins: LaTeX, Lean, setup, the theory programs, comments, user questions, Wolfram, codex, claude-code; `registry.ts` lists them                                                  |
| `agent/`        | The entry assistant (`entryAgent.ts`)                                                                                                                                                      |
| `controllers/`  | Progress and settings views, model access, onboarding, edit approval (`approval/`), transcript export (`export/`), the service (`server/`), and the host-side session modules (`session/`) |
| `shared/`       | App wire contracts (`ipc.ts`, settings rows and handlers, session frames and host requests) and the host-neutral logic over them                                                           |
| `ui/`           | The browser UI kit all three hosts render with (`wa/`, `styles/`, `markdown/`, `copy/`); see [`ui/README.md`](../packages/texra/src/ui/README.md)                                          |
| `latex/`        | LaTeX compilation, diffing, formatting and log parsing; see [`latex/README.md`](../packages/texra/src/latex/README.md)                                                                     |
| `model/`        | Model options, provider presentation, setup credentials and defaults                                                                                                                       |
| `common/`       | The app's file rules and workspace file listing (`files/`)                                                                                                                                 |
| `platform/`     | Node defaults for host services (`defaults/`)                                                                                                                                              |
| `utils/`        | App leaf helpers: pasted images (`files/`), binary lookup, tool checks and the update check (`system/`)                                                                                    |
| `hosts/`        | UI host descriptors shared by the three hosts                                                                                                                                              |
| `housekeeping/` | A LaTeX build's files                                                                                                                                                                      |
| `telemetry/`    | Usage-log reporting                                                                                                                                                                        |
| `types/`        | Ambient declarations                                                                                                                                                                       |

`packages/llm/src` (`@texra-ai/llm`) is model access. The hosts are
`packages/extension`, `packages/desktop` and `packages/cli`.

## Picking between the general-sounding names

- **`shared/`**: shapes both sides of a process or wire boundary must agree on
  (extension host ↔ webview, main ↔ renderer, client ↔ backend), with the
  host-neutral logic that reads them.
- **`ui/`**: runtime browser UI that imports `lit`. Reusable webview UI goes
  here, not in a host package or `shared/`.
- **`common/`**: cross-cutting logic with domain meaning that is not a wire
  contract, such as error classification.
- **`utils/`**: leaf helpers with no domain knowledge; if it could be an npm
  package, it goes here.

When two fit, take the one with tighter constraints: `shared/` holds no
Effect programs that read or write stores (those are `controllers/`), while
`ui/wa/` deliberately depends on Lit.
