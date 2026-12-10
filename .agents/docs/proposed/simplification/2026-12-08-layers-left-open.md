# Layers: what the 2026-12-08 sweep left open

Date: 2026-12-08
Status: proposed
Origin: the Tuesday 2026-12-08 core-and-architecture sweep (layers), read
on `main` at `0f17674`. Its PR gives each rule below an owner:

- a command that runs outside any project;
- what a version probe's answer is;
- the script tool's identity and the reserved `run` plugin id;
- whether a failed attempt resends alone;
- the inbox's close filter;
- an origin endpoint's rule;
- a context replacement and a submitted output, which become typed result
  fields instead of tool names the fold matched;
- a launch's pasted media;
- a script run's own call id.

The items it closed are marked in the 2026-12-04, 2026-12-05 and 2026-12-06
layer notes.

## Rules decided per host: none found

A scan of the three hosts found no decision, sequence or derivation that
two or three hosts write themselves. It covered the extension, the
desktop's main process and the CLI outside its Ink components. Comparing
their sources line by line, pair by pair, the only shared lines were calls
into one owner (`Sessions.closeAll`, `subscriptionProvider`,
`telemetryNoticeIfDue`) and type signatures.

Where it looked, the owner is already in `packages/texra/src/controllers/`:

- opening a session: `openProjectSession.ts`;
- starting, resuming and forking a run: `hostRunActions.ts`;
- host requests: `openGuiWindow`;
- provider keys: `providerKeyActions`;
- setting writes: `applyStateSettingUpdate`;
- the telemetry notice;
- the process layer;
- the update check.

What still differs is each host's own presentation, held back on purpose:

- the `closeAll` finalizers, placed in each host's teardown order;
- the sign-in flow: a progress notice and confirmation in VS Code, a
  browser-first copy-link sheet on the desktop;
- tool-edit preview copies: a persistent directory with an untitled
  hand-off in the extension, a temporary directory per request on the
  desktop;
- the attention badge, against the dock badge and notifications.

The small controllers (`launchConfig`, `runActionPolicy`, `taskList`,
`windowNotices`, `taskFiles`, `surfaceLaunch`, `hostCallFailure`) each hold
a rule; none only forwards.

## Open

1. **Summary and replacement messages are told apart by a text prefix**
   (`COMPACTION_SUMMARY_PREFIX` and `AGENT_REPLACEMENT_PREFIX`;
   `isSummary` in `compaction.ts`, `kindOf` in `ContextTool.ts`). The fact
   is known when the message is written. Carrying it changes the stored
   message model of `context.edit`, so it bumps that row's version and
   needs its own design.
   Landed 2026-12-08: a stored user message carries `kind` (`summary` or
   `replacement`), written by the compaction and `agentReplacement`, kept
   by a fork's seed, and read by the range and the `context` tool's view;
   the prefixes stay as the model's text, file-local. `context.edit` v4.
2. **A sibling call is told by its call id's prefix.** `agentChild.reusable`
   tests `row.callId.startsWith(`${script}/`)` because a `tool.result` row
   carries no origin. Giving the row its origin is a stored-format change.
   Landed 2026-12-08: no row changed. The calling response's records in
   the run state carry each call's `script.call` row, so `reusable` reads
   the issuing script there. No other reader parsed a call id.
3. **A call's working root is written eight times**
   (`workingDirectory ?? roots.workspace`). Making it one read needs a
   public `ToolEnv` field, and two fallbacks that answer a string (`'.'`,
   `''`) would still differ.
   Landed 2026-12-09: the launch decides it once (`RunLaunch.cwd`,
   `enterRun`) and a call reads `ToolEnv.cwd`: the path resolver (a path is
   workspace-relative exactly when that directory is the workspace), grep,
   bash, `plugin_manager install`, the command approval, the hooks, the
   opening prompt and the agent CLIs. The prompt's `'.'` meant "no
   directory" and is gone; the hook input keeps `''`, its `cwd` being a
   string. `workingDirectory` stays beside it for the readers that ask
   whether the run named one (a child's launch and its approval, Codex's
   resumed thread, a child's delivery). The session's edit-path base reads
   the run's view, not a call, and stays.
   Left: a fresh run's `workingDirectory` is its launch's, a resumed run's
   the stored one, which registration pins to the workspace
   (`pinRunWorkingDirectory`), so those readers see "named one" only after
   a resume. Pinning before the launch reads it would make the two fields
   one; it adds the working directory to every child's delivery and agent
   approval, so it is a decision.
4. **Landed in the same PR: only the host's own tools state
   `submitsOutput` or `contextEdit`.** The third-party wrapper
   (`packages/harness/src/tools/thirdPartyTool.ts`) drops both from an MCP
   server's or a native plugin's result, so `submit_output`'s check and the
   `context` tool's range check stay the only way in.
5. **Landed 2026-12-08: a step's pinned hook is a record.**
   `tools.offered` stored each hook as `<plugin>@<digest>#<hook>` and a
   resume parsed it back, the event cut from the hook id's spelling. A pin
   is now `{ event, plugin, hook, revision }` (`PinnedHookSchema`).
   `tools.offered` v2.

## Checked and refused

- `holder === 'here' && position !== 'ready'` (`acceptsFollowUp`,
  `runSection`) and `agent && !program && hasSavedSteps` (compaction, follow
  up) each look alike but mean different things at their two sites.
- `readsSkipped` reads a typed error name a script also sees, not text.
- The transcript's display by tool name (`toolRowSections`, `toolKind`,
  `toolInputPreview`, the timeout table) is the row model working as
  designed, with a stated `card` as its override.
- `texra tasks start` decoding its own payload instead of with
  `decodeLaunchConfig` saves no element and changes the wording of a failure
  that cannot happen.
- `programOrigin` reads a program's origin from its qualified name
  (`own:`, `<plugin>:`): the name is what the launch resolves the program
  by, so a stored origin beside it would be a second fact that could
  disagree.
- A declared MCP tool name (`mcp__<server>__<tool>`, `mcpServerOfToolName`)
  is the grammar of a name a person or plugin writes, read where it is
  resolved, not a fact a row's writer knew.
- A `plugin.fact/<kind>` key in `stored_kind` is the table's own key;
  storing its parts apart is a store schema change for no reader.
