# Bot's model has no owner

Found on 2027-01-02 by reading the code; not reproduced in a running app.

Bot has one saved model (`BOT_MODEL`, `packages/texra/src/model/modelOptions.ts`,
"shared by its entry points"). Each entry point applies it by a rule of its own:

- **The composer**, a Lit component, decides whether a pick is for Bot: the
  project is Bot's, no coding agent is chosen, and the run is a top-level agent's,
  or the form `launchesBot`. It then sends `setBotModel` in place of `run.model`
  (`renderModelPicker`, `packages/texra/src/ui/progress/components/SessionComposer.ts`).
- **The launch form** starts on it: `reconcileLaunch`
  (`packages/texra/src/shared/session/surface.ts`) fills in the saved model whenever
  `launchesBot` holds and the host sends one, which it does only for Bot's project.
- **The window** checks only that the project is Bot's, then switches the run and
  saves the model (`setBotModel`, `packages/texra/src/controllers/session/openGuiWindow.ts`).
- **Slack** reads the saved model, or saves a first one, and moves an open run to it
  (`deliver`, `packages/desktop/src/main/slack/inbox.ts`).
- **`texra chat --bot`** never reads it: it starts on the chat's default model
  (`resolveChatDefaults`, `packages/cli/src/chat/tui/runChatTui.tsx`).

**Recommended:** one module in `packages/texra/src/controllers/session/` that says
whether a run is a Bot conversation, which model it starts on and what a pick saves.
The window and Slack call it. The composer then sends the same pick for every run,
and its Bot branch goes.

**Needs a decision:** whether `texra chat --bot` should use the saved model too. It
changes what that command costs by default. The composer is also being changed in
#15976, so this waits for that to land.
