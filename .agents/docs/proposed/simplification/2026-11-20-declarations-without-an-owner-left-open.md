# Style declarations repeated in each web component: open items

Date: 2026-11-20
Status: proposed
Origin: the scheduled audit for ad hoc and duplicated code, run on 2026-11-20
over the webview UI, the terminal client, the plugins and the hosts. Its
finding was one recurring kind of duplication: a declaration written out at
each call site when it has, or should have, one owner. The CLI flag, tool
input field, usage-error and component base class instances have landed, and
the plugin tools two other items named are gone. This note keeps what is
left, all of it in the web UI's styles, and the candidates it declined.

## Open

Each part changes computed styles, so each wants a visual check (the design
harness in `packages/desktop/design-harness/`, or the running views) that an
unattended run cannot do.

1. **Three style idioms are still written per component.** The base classes
   in `packages/texra/src/ui/litBase.ts` (`TexraElement`,
   `TexraSignalElement`) own the pair `designTokens, commonViewStyles` for
   the components that opened with exactly that pair. Left:
   - Nine components open with `designTokens` and no `commonViewStyles`
     (`StageList`, `UserMessage`, `FileSelectGroup`, `RunTab`, `ScriptStage`,
     `LaunchAttachments`, `UsagePanel`, `NewTaskHero` under
     `packages/texra/src/ui/progress/components/`, and
     `packages/texra/src/ui/progress/ProgressApp.ts`). They cannot adopt the
     base without gaining `commonViewStyles`, so they want either a
     tokens-only base or a confirmed-safe addition of the second sheet.
   - `:host { display: block; }` is repeated in about 34 components. Do not
     put it in `designTokens`: hosts that are inline or flex would change.
   - `truncateDeclarations`
     (`packages/texra/src/ui/styles/controlStyles.ts`),
     `overlineDeclarations`
     (`packages/texra/src/ui/styles/commonViewStyles.ts`) and
     `panelFrameStyles` (`packages/texra/src/ui/styles/surfaceStyles.ts`) are
     interpolated into per-component selectors at about 34 sites in 21 files.
     `.truncate` and `.overline` classes exist as separate sheets for the
     desktop's light DOM (`truncateStyles`, `overlineStyles`); the Lit
     components could adopt those classes in place of interpolating the
     declarations, which changes their templates and their selectors.

## Checked and left

- **One attention follower for both GUI hosts**
  (`packages/extension/src/progressView/ProgressViewProvider.ts`,
  `packages/desktop/src/main/desktopAttention.ts`): the two loops share only
  the pairing of each view with the one before it over `attentionOf`. The
  desktop follows many projects, dismisses per project and sums one badge;
  the extension reveals the first arrival and chimes a completed task. A
  shared helper needs a port as wide as the two bodies, and which finished
  run a host announces is a product decision.
- **A `whenAlive` helper for the desktop's `!window.isDestroyed()` guards**
  (`packages/desktop/src/main/`): each guard does something different, so a
  helper would cover only some of them.
- **Moving `fileFlag` beside `modelFlag`**: it is used in one file
  (`packages/cli/src/commands/run.ts`), so moving it is an extraction for one
  caller.
- **`optionalInput` for an optional tool-input field with no description**:
  the helper (`packages/harness/src/tools/core/inputSchema.ts`) is for the
  described case, and where the description sits changes the JSON Schema the
  model sees, so a field annotated on its inner schema keeps its raw form.
