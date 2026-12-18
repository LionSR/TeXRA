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

1. **A custom endpoint is validated twice, and the two rules disagree.**
   `baseUrl` in `packages/harness/src/model/modelSettings.ts` rebuilds a
   stored endpoint as scheme, host and path, so it silently drops
   credentials, a query string and a fragment, and passes a string it cannot
   parse as `https://<raw>`. `endpointViolation` in
   `packages/llm/src/protocol.ts` rejects exactly those parts, and the run
   history enforces it again when it writes a row. The settings row
   (`packages/harness/src/shared/state/providerSettings.ts`) has no check of
   its own. A value such as `https://gw.example/v1?api-version=2024` is
   accepted and changed without a word. The fix checks the row with
   `endpointViolation` when it is written and keeps only the scheme default
   and the trailing-slash trim in `baseUrl`. It refuses values that are
   stripped today, so it is a decision.
2. **The delegation timing rule is worded twice in model-facing text.**
   `CHILD_TIMING` in
   `packages/harness/src/agent/runtime/delegation/inputFields.ts` and a line
   of the `script` tool's description
   (`packages/harness/src/tools/codemode/ScriptTool.ts`) both say how
   `background` and `timeoutMs` behave. Building the line from
   `CHILD_TIMING` is a prompt change, reviewed as the final resolved prompt.
3. **Which tools start a run, and what a start call is called, has three
   readings that disagree.** `CHILD_TOOLS` and `childRunOf` in
   `packages/harness/src/shared/transcript/scriptStage.ts`,
   `DELEGATION_TOOLS` in
   `packages/harness/src/shared/transcript/toolRowSections.ts`, and the
   preview keys in `packages/harness/src/shared/tools/toolInputPreview.ts`.
   `self` starts a child run but gets the generic card sections; a
   `program` call with a label is named by its label in the script stage
   and by its name elsewhere; the preview strips a namespace the other two
   keep. One table and one naming function would decide it, but each
   disagreement is a choice of which reading wins.
4. **A local plugin stores its path twice.** `installedPlugins.ts`
   (`packages/harness/src/common/plugins/installedPlugins.ts`) writes the
   same directory as `source` and `path`, and whether a plugin is local is
   read from whether `commit` is set. An optional `origin` record in
   `InstalledPluginSchema`
   (`packages/harness/src/shared/schemas/installedPlugin.ts`) would hold
   the git fields once. It changes the stored `plugins.installed` record.
5. **Smaller leads the scans found, not yet checked to the end.**
   `routeDecision.ts`
   (`packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`)
   tests a plan's credential kind where it decides whether a plan is tied
   to a backend; the picker's sign-in sentences in
   `packages/harness/src/model/computeModelOptions.ts` may differ from what
   the subscription credential raises; and the Claude Code plugin
   (`packages/texra/src/tools/agentCli/claudeAgent.ts`) words its own
   unreadable-key message.

## Checked and left

- The office file types as two lists
  (`packages/harness/src/utils/files/mimeUtils.ts`) are item 5 of the
  2026-12-15 responsibility note, a decision recorded there.
- The extension's welcome-page actions call the same programs as the
  palette commands: one owner with two callers.
- The persistent reasoning deadline keeps both its wire value and its
  milliseconds: the SDK types the wire value as a literal, and parsing it
  back would read worse than the two constants.
