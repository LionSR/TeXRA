# The largest design problems: what the 2026-11-28 evening sweep left open

Date: 2026-11-28
Status: proposed
Origin: the scheduled evening sweep on `main` at `fb6308ea10`. Each part
lands what it can and records here what needs a design decision or more
room than one run.

## Harness tools and session layer

The part over the built-in tools (`packages/harness/src/tools/`) and the
session and process layer (`packages/harness/src/effect/`,
`packages/harness/src/platform/`) landed five changes: the executions route
table alone says where an action runs, one reader of what a run's workspace
files resolve from, the `Sessions` service built as a plain value, the
file tools' single-caller helpers inlined, and a tool's script value typed
and declared by one `returns` schema. What it found and did not land:

1. **`formatFileView`'s `maxLines` is an option for one caller.**
   `packages/harness/src/tools/formatting.ts` caps a view at 2000 lines;
   `read_file` takes the default, and the executions tool's file reads pass
   `Infinity`, so a generated file read through
   `/executions/{id}/files/{path}` returns every line while the same file
   read with `read_file` is cut. Dropping the option gives both the cap, a
   behavior change for the executions reads (a long file then ends with
   `...(truncated, N more lines)` and pages with `view_range`). Needs the
   owner's word on whether the executions read should be bounded.

2. **The `workspace/` retry in `/executions/{id}/workspace-files/{path}`**
   (`readWorkspaceFile`, `packages/harness/src/tools/ExecutionsTool.ts`)
   accepts the form the CLI's history detail prints
   (`packages/cli/src/runtime/history.ts`), which the model never reads
   from the tool's own listing. It is a second spelling of one path for a
   surface the model does not see; deleting it refuses a path a person
   copied from `texra history show`. Left for the owner.

3. **A refused candidate whose reason is gone.**
   `HARNESS-line-range-one-field-name` in
   `.agents/docs/refuted-candidates.json` keeps `view_range` because the
   memory tool mirrors a provider's memory tool; that tool left with #15163
   (file-based memory), so `view_range` survives only on the executions
   tool, beside `read_file`'s `range`. The rename is still a model-facing
   change, so the entry wants a fresh ruling rather than a silent edit.

4. **The guide's script example reads a field no program returns.**
   `docs/guide/multi-agent-workflows.md` chains `program('edit', …)` results
   through `result.value.changes`; no listed program is named `edit`, and a
   child call's value carries only its end's `response`, `files` and
   `structured` with its run and spend (`ChildResultSchema`,
   `packages/harness/src/agent/runtime/delegation/agentChild.ts`). The
   example wants rewriting over a program that exists.
