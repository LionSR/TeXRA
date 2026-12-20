# One owner per fact: open items

Date: 2026-12-18
Status: proposed

Origin: the scheduled ownership sweep on 2026-12-18. Three read-only scans
looked for facts and decisions with two owners in `packages/llm`, the
harness's model, tools, shared, common, platform and utils code, the app
outside `ui/`, and the hosts' non-UI code. The two pull requests that carry
this sweep land the items that keep behaviour, plus one bug fix (audio a
protocol refuses). The items below change what a person sees, change a
stored format, or need a decision first.

## Open

1. **Which tools start a run, and what a start call is called, has three
   readings that disagree.** `CHILD_TOOLS` and `childRunOf` in
   `packages/harness/src/shared/transcript/scriptStage.ts`,
   `DELEGATION_TOOLS` in
   `packages/harness/src/shared/transcript/toolRowSections.ts`, and the
   preview keys in `packages/harness/src/shared/tools/toolInputPreview.ts`.
   `self` starts a child run but gets the generic card sections; a
   `program` call with a label is named by its label in the script stage
   and by its name elsewhere; the preview strips a namespace the other two
   keep. One table and one naming function would decide it, but each
   disagreement is a choice of how a card reads, so it is left for the UI
   and terminal work.
