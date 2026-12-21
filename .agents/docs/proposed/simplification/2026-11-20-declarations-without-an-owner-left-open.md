# Style declarations repeated in each web component: open items

Date: 2026-11-20
Status: proposed
Origin: the scheduled audit for ad hoc and duplicated code, run on 2026-11-20
over the webview UI, the terminal client, the plugins and the hosts. Its
finding was one recurring kind of duplication: a declaration written out at
each call site when it has, or should have, one owner. The CLI flag, tool
input field, usage-error and component base class instances have landed, and
the plugin tools two other items named are gone. This note keeps what is
left, all of it in the web UI's styles.

## Open

Each part changes computed styles, so each wants a visual check (the design
harness in `packages/desktop/design-harness/`, or the running views) that an
unattended run cannot do.

1. **Two style idioms are still written per component.** The base classes
   in `packages/texra/src/ui/litBase.ts` (`TexraElement`,
   `TexraSignalElement`) own the pair `designTokens, commonViewStyles` for
   the components that opened with exactly that pair. Left:
   - Eight components open with `designTokens` and no `commonViewStyles`
     (`StageList`, `UserMessage`, `FileSelectGroup`, `RunTab`, `ScriptStage`,
     `LaunchAttachments`, `UsagePanel` under
     `packages/texra/src/ui/progress/components/`, and
     `packages/texra/src/ui/progress/ProgressApp.ts`). They cannot adopt the
     base without gaining `commonViewStyles`, so they want either a
     tokens-only base or a confirmed-safe addition of the second sheet.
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
