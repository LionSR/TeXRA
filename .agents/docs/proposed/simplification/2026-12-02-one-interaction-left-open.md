# One interaction, one implementation: what the 2026-12-02 sweep left open

Date: 2026-12-02
Status: proposed

Origin: the scheduled UI and CLI sweep for hosts that re-word a fact or
re-decide a status's label, tone or glyph. The PR that adds this note asks a
headless retry once (the prompt printed its summary two or three times), has
every ready, set and installed mark read the success tone, and has the
notices and status marks that named a glyph or a tone read the tone table
(`packages/texra/src/ui/copy/runStatus.ts`).

It checked what merged since 2026-11-28 for the same problem: the `task`
tool (#15311) adds no status display of its own (its card is a delegation
card, its status the tool row's `toolRowLook`), and #15338, #15340, #15343
and #15344 touch no wording, status or tone in the UI.

## Open

1. **The terminal's request cards each pick a frame colour.**
   `packages/cli/src/chat/tui/modals/`: a command, a plugin trust and a
   retry are `COLOR_WARNING`, a plan `COLOR_INFO`, an edit `COLOR_HINT`, a
   proposal `COLOR_ACCENT`, and a question `COLOR_SUCCESS` with a double
   border. The web cards have one frame for every kind, and the status a
   request puts its run in is "Waiting on you", whose tone is `warning`.
   One frame tone for every card (`runStatusLook('waitingOnUser')` through
   `TONE_PAINT`) would delete the per-card choice; the colours are visible,
   so it is the owner's call.
   Landed 2026-12-15: every card's frame is `REQUEST_CARD_COLOR`
   (`modals/ConfirmCard.tsx`), the waiting-on-you tone through
   `TONE_PAINT`; `ConfirmCard` takes no colour and `COLOR_INFO` is gone.
2. **A turn folds by `position === 'running'`**
   (`packages/texra/src/ui/progress/components/StageList.ts`) beside the
   same file's `isWorking`. They differ for an interrupted run (the open
   turn stays open) and for a run another process holds (`isWorking` is
   false there, so it would fold a turn still being worked). Which one the
   transcript's open turn follows is a decision first.
3. **The headless proposal prompt prefixes a script's request with
   "Script agent request:"** (`packages/cli/src/runtime/approval/approvalSummaries.ts`)
   where the web card and the terminal card show `SCRIPT_REQUEST_COPY.title`
   alone. Dropping it changes `texra run`'s prompt text.
   Landed 2026-12-15: the headless prompt opens with `proposalAsk`, the
   cards' ask, for a script's request as for any other proposal.

## Checked and declined

- **Entry 12 of `2026-11-27-ui-kit-bypasses-left-open.md`** (a warning
  coloured by hand in `PluginTrustRequest.tsx` and `AgentProposal.tsx`).
  The web card paints the same two lines in the warning colour with no
  glyph, so `ToneLine`'s marker would make the terminal the one host that
  marks them.
- **The danger callouts** in `packages/texra/src/ui/progress/ProgressApp.ts`
  and `packages/desktop/src/renderer/editorFileNotice.ts`. Their glyph now
  reads the tone table; the frames differ in size, role and content, and a
  shared callout would take all three as options.
