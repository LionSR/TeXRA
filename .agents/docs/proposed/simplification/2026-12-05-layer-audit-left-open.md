# Logic in the wrong layer: what the 2026-12-05 audit left open

Date: 2026-12-05
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`6cba3eb`. It ran no new sweep: the
[2026-12-04 note](2026-12-04-layer-audit-left-open.md) lists eight open
items and the 2026-12-03 note five, and open work outranks new finds. It
read each one again and took the four that a decision could close inside
the run.

The PR that adds this note lands four findings, one commit each.

- **Memory paths have one owner** (item 1 of 2026-12-04). The step's memory
  section (`packages/harness/src/agent/memory/memoryLayout.ts`) states each
  folder's path at every step; `<workspace_info>` lists none. The step no
  longer reads the stored opening text for a heading, `memorySection` has no
  `includePaths`, the opening takes no memory folders, and the file-tool
  list (`MEMORY_FILE_TOOLS`) is tested once, beside the folders it guards.
  A run resumed with its storage moved now names the folders its file tools
  accept, where the opening kept the old ones.
- **The attachment summary names no tool** (item 2).
  `formatAttachmentSummary` ended "Use the read_file tool to read them."
  for a run that may not offer it.
- **`texra tasks start` sends the instruction as typed** (item 8). The
  wrapper that says "This CLI run exits after your final response" is
  `texra run`'s.
- **`'Set API key'` is written once** (item 6 of 2026-12-03): the banner
  and the provider row read `INSTRUCTION_ACTION_BUTTON_LABELS`.

## Open

Items 3 to 6 of the 2026-12-04 note and items 2, 4 and 5 of the 2026-12-03
note stand as written. Read again this run:

1. **Item 3 (`ExecutionsTool` and the `workspace/` prefix).** The prefix is
   how `texra history` keeps a run's workspace files apart from its
   generated files in one merged list
   (`packages/cli/src/runtime/history.ts`), so the CLI cannot simply print
   the bare path. The fallback goes when the listing names the two groups
   separately, which changes `texra history --json`.
   Landed 2026-12-06 (the [2026-12-06 note](2026-12-06-layer-audit-left-open.md)).
2. **Item 4 (`capsOver`).** Moving the walk beside `toStop`
   (`packages/harness/src/agent/runtime/spendCap.ts`) deletes nothing until
   the detached-child question is answered: whether `treeUsage` of a run
   still counts a child it detached decides which walk is right.
   Landed 2026-12-06 in #15399 (see item 4 of the 2026-12-04 note).

## Checked and left

- **Item 5 (enabling a model that cannot run yet)** and **item 6
  (`turnLayout`'s three tool names)** each need the decision their entry
  names; nothing new was learned.
- **Item 7 (the LaTeX tab's `pathLines`).** Not a copy of `needs`: the
  compiler's `needs` is one group (any supported compiler), and the tab
  shows two lines, one per tool. Deriving it would show one compiler path
  and add a Perl line.
