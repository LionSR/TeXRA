# The largest design problems: what the 2026-11-28 evening sweep left open

Date: 2026-11-28
Status: proposed
Origin: the scheduled evening sweep on `main` at `fb6308ea10`. Each part
lands what it can and records here what needs a design decision or more
room than one run.

## Harness tools and session layer

The part over the built-in tools (`packages/harness/src/tools/`) and the
session and process layer (`packages/harness/src/effect/`,
`packages/harness/src/platform/`) landed four changes: the executions route
table alone says where an action runs, one reader of what a run's workspace
files resolve from, the `Sessions` service built as a plain value, and the
file tools' single-caller helpers inlined. What it found and did not land:

1. **A script's value type is stated by hand beside the value the tool
   builds.** A tool whose result carries a `value` declares that value's
   TypeScript type as a string, `scriptReturns`, which `declarationOf`
   (`packages/harness/src/tools/codemode/declarations.ts`) prints into the
   `script` tool's declarations. The code says so itself: "Nothing derives
   one from the other … so change the two together" (`defineTool`,
   `packages/harness/src/tools/core/definition.ts`; the same note on
   `ToolDefinitionSchema.scriptReturns`,
   `packages/harness/src/shared/schemas/toolDefinition.ts`). Eight tools
   carry one: `executions`, `wake`, `resources`, `context`, `self`
   (`packages/harness/src/tools/`), `agent` and `program`
   (`packages/harness/src/agent/runtime/delegation/`), and
   `lean_diagnostics` (`packages/texra/src/tools/lean/LspTools.ts`), and
   `packages/harness/example/acceptance.ts` shows an embedder one. Nothing
   checks a string against its builder: `agent()`'s value spreads the
   child's whole `RunEnd` output (`childResult`, `AgentTool.ts`), so a field
   added there reaches a script undeclared.

   Proposed: `defineTool` takes `returns`, an Effect Schema of the value,
   in place of `scriptReturns`; the definition carries the schema as it
   carries `schema` (runtime-only), `declarationOf` renders it with the same
   JSON Schema to TypeScript renderer it uses for the input (`typeOf`), and
   each builder types its value as `typeof S.Encoded`. Some schemas exist
   already (`HistoryPageSchema`, `ContextReplaceSchema`); `resources`,
   `wake` and the child-result envelope need theirs.

   Risk: medium. The `script` description's declarations change wording
   (the renderer writes `Array<Array<string | number | null>>` where a hand
   string wrote `(string | number | null)[][]`), `DefineToolOptions` loses a
   public field on the `./plugins` entry (`npm run docgen`), and the
   child-result schema must state every `RunEnd` output field a script may
   read today, `changes` included.

2. **`formatFileView`'s `maxLines` is an option for one caller.**
   `packages/harness/src/tools/formatting.ts` caps a view at 2000 lines;
   `read_file` takes the default, and the executions tool's file reads pass
   `Infinity`, so a generated file read through
   `/executions/{id}/files/{path}` returns every line while the same file
   read with `read_file` is cut. Dropping the option gives both the cap, a
   behavior change for the executions reads (a long file then ends with
   `...(truncated, N more lines)` and pages with `view_range`). Needs the
   owner's word on whether the executions read should be bounded.

3. **The `workspace/` retry in `/executions/{id}/workspace-files/{path}`**
   (`readWorkspaceFile`, `packages/harness/src/tools/ExecutionsTool.ts`)
   accepts the form the CLI's history detail prints
   (`packages/cli/src/runtime/history.ts`), which the model never reads
   from the tool's own listing. It is a second spelling of one path for a
   surface the model does not see; deleting it refuses a path a person
   copied from `texra history show`. Left for the owner.

4. **A refused candidate whose reason is gone.**
   `HARNESS-line-range-one-field-name` in
   `.agents/docs/refuted-candidates.json` keeps `view_range` because the
   memory tool mirrors a provider's memory tool; that tool left with #15163
   (file-based memory), so `view_range` survives only on the executions
   tool, beside `read_file`'s `range`. The rename is still a model-facing
   change, so the entry wants a fresh ruling rather than a silent edit.
