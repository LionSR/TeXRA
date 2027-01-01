# A transcript a person can read

Date: 2026-11-27
Status: proposed (what is under "Open" is not built)

Origin: the owner's comments on the desktop app's conversation view over one
afternoon, generalized, and one pass over every kind of run in a recorded
store (since deleted) rendered in the real Electron app in both themes. The visual reference the owner named is
Orca (github.com/stablyai/orca), whose transcript rows are flat lines: an
icon, a quiet verb, the target in the reading colour, quiet facts at the end,
one disclosure, no separators and no frame around a row.

## The rules the comments come to

1. **Say a thing once.** A row does not repeat its neighbour, its own header
   or its own icon.
2. **Call a thing what it is.** A command is not an agent, a report from an
   agent is not the person's message, a machine identifier is not a label.
3. **A control sits on what it acts on, and opens it in place.**
4. **What looks clickable acts.** A link or a button that does nothing is a
   defect, however the click was lost.
5. **A list shows what a person can still act on.** What ended and left its
   result elsewhere leaves the list.
6. **Readable in every theme**, drawn from the theme's tokens.
7. **Flat and quiet.** One line a row, secondary text secondary, no frame
   inside a frame.
8. **Ask the person only for what needs them.** A run asks through an
   explicit question, not by putting everything up for review.

## Open

Each is an instance of a rule above, seen in the pass and not changed.

- **Rule 2. A command's pane is still under the "Agent" tab.** Its command is
  now the first line of its session, on the output's surface with no frame
  (`packages/texra/src/ui/progress/components/RunConversation.ts`), but the
  pane opens under the "Agent" tab with a conversation header
  (`packages/texra/src/ui/progress/components/RunHeader.ts`) and shows no
  exit line when the command ends.
- **Rule 2. A stopped server reads "Error".** A command a person or its task
  stopped is drawn with the failure mark. A stop is not a failure.
- **Rule 5, 1. Three homes for one agent.** An agent a task started is in the
  task list, in the Activity panel
  (`packages/texra/src/ui/progress/components/BackgroundTasksPanel.ts`) and in
  its call's row.
- **Rule 1. An agent call's card repeats its child.** "Completed
  'golden_child'" opens to the instruction and result the child's own
  conversation shows.
- **Rule 1. A read's card repeats its header.** "Read notes.tex" opens to
  `File: notes.tex`. The link could be the header.
- **Rule 7. Absolute paths.** A call's header shows a path from the
  filesystem root, which wraps to two lines. A path inside the project should
  be shown from the project's root.
- **Rule 8. Review.** See "Related: asking the person" in
  `d54e7c5:.agents/docs/proposed/architecture/2026-11-27-how-a-report-reaches-the-receiving-model.md`.
- **The terminal client.** The pass covered the progress view. The CLI got
  the sender of a received message and nothing else; its script popup and
  tool rows were not re-read against these rules.
