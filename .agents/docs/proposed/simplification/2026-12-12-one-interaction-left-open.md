# One interaction, one implementation: what the 2026-12-12 sweep left open

Date: 2026-12-12
Status: proposed

Origin: the Saturday UI and CLI sweep for one fact worded or formatted by
two implementations (`packages/texra/src/ui`, `packages/desktop/src/renderer`,
`packages/trace-viewer`, `packages/cli/src/tui`, `packages/cli/src/chat/tui`
and the headless output). It read what merged since 2026-12-10 (#15446,
#15448, #15451, #15452, #15453, #15463, #15466, #15467, #15469) and the open
entries of `2026-12-11-terminal-left-open.md`,
`2026-12-10-ui-kit-bypasses-left-open.md`,
`2026-12-09-one-interaction-left-open.md` and
`2026-12-09-hover-hints-left-open.md`; every open entry there still needs a
decision first and is unchanged. It then scanned for a second formatter of
a duration, a relative or absolute time, a count, "n of m", a token count,
a cost and a model name, and for a status literal shown raw.

The PR that adds this note:

- has every row that says how long ago a run was active read
  `formatRelativeTime` (`packages/texra/src/ui/copy/format.ts`, now with a
  narrow style) through `relativeTimestamp`
  (`packages/texra/src/ui/progress/formatters/timestampUtils.ts`): the run
  row's title line and meta line and the task panel's idle clock painted
  WebAwesome's `wa-relative-time`, which rounds by its own unit table, so at
  fifty minutes the row read "1h ago" while its tooltip read "50 minutes
  ago";
- has the run row call a run's untaken messages "queued messages", as the
  composer's heading (`queuedMessagesTitle`) and the terminal do, where it
  said "unread messages".

## Open

1. **A listed run's time is a string the readers parse back.**
   `AgentRunListingEntrySchema.timestamp`
   (`packages/harness/src/shared/schemas/runRecords.ts`) is the run's
   `launchedAt` written as an ISO string (`agent/storage/runListing.ts`);
   `/resume` (`ResumeListForm.tsx`) parses it again and falls back to the
   raw string when it does not parse. Carrying the number is a public
   schema change and `texra history list --output-format json` prints the
   field, so it is a wire decision first.
2. **A queued-message count is still worded three ways.** The run row and
   the terminal's exit warning say "2 queued messages", the terminal bar
   "queued 2" (`packages/cli/src/chat/tui/panes/statusBarDisplay.ts`) and
   `/status` "queued messages: 2" (`sessionStatus.ts`, a `key: value` list).
   One `queuedMessagesCount` in `@ui/copy/queuedMessages.ts`, with the
   bar's "queued 2" as its narrow form, waits for open PR #15471, which
   edits `statusBarDisplay.ts`; with only the row reading it, it would be a
   single-caller helper.
   Landed 2026-12-13: #15471 merged; the run row, the exit warning and the
   bar read `queuedMessagesCount`, the bar its narrow form. `/status`
   keeps its `key: value` line.
3. **The run row's relative time ticks every 30 seconds.** Under a minute
   `formatRelativeTime` names seconds, so the row can read "now" for up to
   half a minute; the tooltip already did. A faster tick for every row, or
   no seconds in the row, is a presentation call.
   Decided 2026-12-15, no change: the row already says "now" under a
   minute (`relativeTimestamp` names no seconds), so the 30-second tick
   only lets a minute count lag by half a minute, which a relative clock
   may; a faster tick for every row costs more than it says.

## Checked and left

- **Durations**: every elapsed or wall time in the web views, the terminal
  and the headless line reads `formatCompactDuration`, `formatWallTime`,
  `formatResetDuration` or `Duration.format`; none is hand-written.
- **Absolute times**: `formatShortDateTime`, `TIME_OF_DAY` and
  `formatUtcSecond` each have one role (a list row, a time of day, a log
  row); `texra history list` prints the ISO string as data.
- **Counts and costs**: every count reads `formatResultCount` or
  `pluralize`; every token count `formatCompactTokenCount` or
  `formatCount`; every cost `usageCostLabel` except the terminal bar's
  task total, a compact chip that says nothing of the plan.
- **Model names**: every surface reads `getModelLabel`,
  `modelSelectionLabel` or `modelChipFacts`.
- **The headless status line's live agents** (`formatActiveChildren`,
  `packages/cli/src/runtime/headless/runProgressRenderer.ts`) name the
  first live agent and its task; the TUI bar's rollup counts every kind.
  They state different facts.
- **A success mark with its label** (`WelcomePage.ts`, `PluginCard.ts`,
  `SubscriptionSection.ts`): the third colours only the icon, so two sites
  still share the markup.
- **The trace viewer's scrubber prints a `run.position` row's raw `at`**
  (`turn.begin`, `turn.end`, `turn.ready`, `waiting`;
  `packages/trace-viewer/src/main.ts`). These are loop points, not run
  statuses, so the run status table has no word for them; a page for
  developers reading a trace may want the literal.
- **The LaTeX dependency card's tone** (`LaTeXTab.ts`) follows from one
  boolean; its wording is entry 4 of the 2026-12-09 note.
