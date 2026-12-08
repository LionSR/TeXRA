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
2. **A sibling call is told by its call id's prefix.** `agentChild.reusable`
   tests `row.callId.startsWith(`${script}/`)` because a `tool.result` row
   carries no origin. Giving the row its origin is a stored-format change.
3. **A call's working root is written eight times**
   (`workingDirectory ?? roots.workspace`). Making it one read needs a
   public `ToolEnv` field, and two fallbacks that answer a string (`'.'`,
   `''`) would still differ.
4. **A tool may now set `submitsOutput` or `contextEdit` on its result.**
   The trust model is the same as for `endTurn` and `edits`. A trusted native
   plugin's tool that sets `submitsOutput` would skip the schema check
   `submit_output` applies; whether the dispatch keeps those fields for the
   built-in tools alone is a decision.

## Checked and refused

- "Could not start" (`end._tag === 'NoExit' && why === 'spawn'`, three
  sites) is a direct read of a tagged union's field; a helper adds an export
  and removes nothing.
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
