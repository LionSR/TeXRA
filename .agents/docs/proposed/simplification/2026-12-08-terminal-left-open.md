# The terminal UI after the 2026-12-08 sweep: what is left open

Date: 2026-12-08
Status: proposed
Origin: the Tuesday terminal sweep (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, the headless `texra run` output and the CLI
help), on `main` at `0f17674`. It read what merged since 2026-12-05
(#15408, #15409, #15414, #15421) for a status or tone decided twice,
wording restated beside `@ui/copy`, hand-written width or key handling,
dead props and render-time repairs, and found none of those in the new
code: the terminal's exports all have readers, every optional prop is
passed somewhere, and a scan for repeated four-line blocks across
`packages/cli/src` found two, each inside one file.

The PR that adds this note:

- has the status colours the terminal still named by hand (a form's error
  or empty frame, an error row, a tool's failure block and exit code, the
  queued-messages title, the plugin and proposal cards' warning lines) read
  `TONE_PAINT` (`packages/cli/src/tui/ui/tonePaint.ts`), and `FormFrame`
  take a tone instead of a colour;
- fixes the headless question prompt, which numbered every question of a
  request `1.`: it heads a question with its place (`2/3`) from
  `numberedQuestionText`, the function the terminal card heads it with,
  and separates an option's description as the card does;
- has the headless proposal prompt read `proposalAsk`, and `texra run`'s
  status line count tool calls as the agent list does (`3 tool calls`, not
  `tools: 3`);
- closes entry 7 of `2026-11-22-ui-kit-bypasses-left-open.md` (the
  question card's answer row is a `PromptInput`);
- drops the root help's second example for the chat and the words
  "tool-use" from the chat command's description.

## Open

1. **The headless question prompt names no topic.** The terminal card
   titles a question with its `header` (or "Question") and the web card
   shows the header as a chip; the headless prompt prints the question
   alone. Whether it should print the header is a wording call.
   Landed 2026-12-15: the headless prompt prints a question's `header`
   on its own line above the question when it has one, and nothing when
   it has none, as the web card shows no chip there.
2. **Skipping differs between the card and the headless prompt.** In the
   card, Esc skips the whole request; at the headless prompt, a blank answer
   skips one question and the next is asked. Which one a skip means is a
   behaviour decision.
3. **The tool edit card states its facts in its own words.** Both branches
   of `ToolEditRequest.tsx` write `+N −M · source: <tool>`, where every other
   surface reads `toolEditDiffLabel` (`Tool edit (<tool>): <path> · +N −M`,
   `packages/texra/src/ui/copy/toolEditPreview.ts`). The card's title
   already names the path, so moving to the label repeats it; the line is a
   presentation call.
   Landed 2026-12-15: the line drops `source: <tool>` and reads
   `formatLineChanges` (with the hunk count beside a shown diff), as the
   web card's meta shows the line changes alone.

The decisions in `2026-12-02-one-interaction-left-open.md` (one frame tone
for every request card, which predicate folds a turn, the headless "Script
agent request:" prefix) and in `2026-12-04-terminal-left-open.md` (one
compact threshold, the scroll-hint row under an open note, the retry card's
guidance line) are unchanged: each still changes what a card shows.

## Checked and declined

- **One helper for "clip the text, keep its suffix"**
  (`userQuestionFreeTextSuggestionLine` in `UserQuestion.tsx`,
  `compactHiddenLineText` in `packages/cli/src/chat/tui/render/scrollBounds.ts`).
  Two sites, and they differ in what an empty prefix and a too-narrow row
  print.
- **The headless status line's `2 agents: drafter +1`** beside the status
  bar's `2 agents · 1 active`: the line names the agent working, the bar
  counts; they state different facts.
- **`texra tasks list` and `texra history list` rows** (padded columns
  against tab-separated fields): each is a documented output a script may
  read.
