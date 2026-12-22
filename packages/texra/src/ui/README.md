# TeXRA design system

`packages/texra/src/ui/` is the one visual system all three hosts render from. This page
holds its rules; the values live in code.

## What the UI has to say

TeXRA is a workspace for opening new research directions, and they are trusted to
do the work. The interface is for the person: to follow what is happening and to step in, not to
supervise each step. Every surface serves one of these:

- **Trust the model.** Commands and edits run without asking by default
  (the approval policy's Auto-approve); a person narrows it to Ask.
  Add no control whose job is to tune or second-guess what the model decides
  for itself: which tool, which model for a sub-agent, how hard to think. A
  request for a person is the exception, and it is shown where the
  conversation ends.
- **Results first.** A finished turn shows its message, what it changed and
  its answer; how it got there is one click away. When the work is shown, it
  is the work itself: the diff, the derivation, the source, undecorated.
- **Made for the person.** The rail, the statuses and the usage meters
  answer a person's questions: what is running, what needs me, what
  finished, what it costs. Autonomy has one vocabulary, the approval
  policy's: Ask / Auto-approve, set in Settings. Under Ask, a request card
  grants a kind of work for the task, and the run header shows that grant
  for as long as the run lives. Every failure the person must act on is shown where
  it happened.

## Layers

1. **Palette:** per host. Desktop and the standalone trace viewer share `--desktop-*` in
   `packages/texra/src/ui/styles/standalonePalette.css`. It carries the TeXRA
   brand:
   - cool neutral surfaces;
   - neutral ink for text;
   - blue as the single interaction accent.

   The extension maps the VS Code theme in
   `packages/extension/src/common/styles/common.css`. Inside someone's
   editor, native beats branded.

2. **Bridge:** `--wa-*`. Each host sets these once from its palette. A
   component never reads a palette token.
3. **Semantic tokens:** `styles/litStyles.ts`. These are the names
   components use, listed under "Type scale" and "Surfaces, corners, heights".
   A step that differs per host reads a `--wa-*` indirection.
   A floating surface (menu, popover, listbox, tooltip, dialog, Monaco's
   widgets) is `--menu-background` inside `--menu-border`, over
   `--floating-shadow`.
4. **Skins:** `styles/controlStyles.ts` and `styles/selectStyles.ts`. These
   are the only place a control's look is defined.
5. **Content surfaces:** `styles/surfaceStyles.ts` owns the common panel frame
   and notice layout. Requests, messages, error disclosures and callouts use
   `--panel-*` geometry and `--message-gap`; component files supply content layout.
   Transcript frames use a trailing gap only; the transcript owns its leading
   inset so margins do not stack across shadow roots.
   The transcript reads as a conversation, not a log. A person's message is
   a bubble at the trailing edge and an answer is its text on the page, so
   neither carries an author line; its time and its Copy and Fork actions
   sit on the line under it, shown on hover or focus
   (`messageMetaStyles` in `styles/messageHeaderStyles.ts`). A tool call or
   a thought is one unframed line (icon, what it did, what to) that opens
   in place. Only an error with details keeps a framed header.
   Two groups keep a long run readable, both computed from the rows
   (`progress/turnLayout.ts`) and closed until opened: consecutive finished
   calls read as one sentence ("Read 3 files and ran 1 command"), and a
   finished turn's work stands behind "Worked for 1m 3s", leaving the
   message and its answer. The turn the run is working on stays open, and
   so does a call still running.
   An answer may show web pages: an `html live` fence, or a page of the
   project named as a picture is (`liveView/LiveView.ts`). A page is any HTML,
   CSS and JavaScript the model writes. It runs in a sandboxed frame with an
   origin and a process of its own and no network, and reaches the app only by
   the messages `LiveView.ts` answers. `liveView/frame.js` runs before it and
   `liveView/frame.css` styles what it leaves alone. A page is given the
   theme's colors under the names in `liveView/pageDocument.ts`; the prompt
   (`LIVE_PAGES` in `packages/texra/src/tools/registry.ts`) tells the model
   those names, so change the two together. When someone has used a page, the
   text of their next message ends with its name and the state it keeps with
   `tell` (`pagesUsed` in `progress/sessionSurfaces.ts`). It is part of the
   text so that they see what was sent; add nothing to a message unseen.
6. **Canvas widgets:** xterm.js and Monaco draw on a canvas and cannot read a
   CSS token. `wa/cssTokenColor.ts` is the one reading of a token as the color
   the host paints; `wa/xtermTheme.ts` and the desktop's
   `packages/desktop/src/renderer/monacoTheme.ts` build their themes from it.
   The desktop's `monacoOptions.ts` and `monacoStyles.ts` beside it supply
   typography, gutter geometry and widget styling for source and diff
   surfaces. Do not override Monaco colors with a second CSS palette.

## The controls

- **Buttons.**
  - `.btn-primary` is the one accent fill, and a view has at most one
    (composer send included).
  - `.btn-secondary` is neutral.
  - `.btn-ghost` is the workhorse.
    Its `.is-row-content` modifier lets the enclosing navigation row own the
    background, avoiding two overlapping hover fills.
  - `.is-link` is prose weight, underlined.
- **One icon per action.** The same action shows the same icon on every
  host, and a button reads it from `ACTION_ICON` (`copy/actionIcons.ts`):
  add, agent activity, an API key, copy, delete what is stored, dismiss or remove from a
  list, edit, export, fork, a guide, install an editor extension, more, open a folder as a project, open
  outside TeXRA (a web page, a folder in the file manager), refresh, rename, reset to a default, retry
  or restart, run in a terminal, search, settings, sign in, stop. Going to
  something inside TeXRA never draws the open-outside icon.
  A desktop button that runs a command reads `desktopCommandIcon`, as the
  palette does; a command that opens a view, and that view's empty state,
  read the view's icon from `WORKBENCH_KIND_META`
  (`packages/desktop/src/shared/desktopShellState.ts`). An error or failure notice is `circle-exclamation`, a
  warning `triangle-exclamation` (`TONE_GLYPH`, `copy/runStatus.ts`). A log
  level's icon and word come from `copy/logLevels.ts`, a run status's from
  `copy/runStatus.ts`.
- **Status badges.** A badge or tag that shows a status takes its variant
  from the status's tone (`toneVariant`, `wa/waVariant.ts`) and its glyph
  from `statusGlyph`; it names neither directly. A labelled one gives
  `renderStatusBadge` (`wa/statusIcons.ts`) the `tone`, which draws both.
- **Hover hints.** A button's hint in its caller's words is `tooltip`, a
  `wa-tooltip` anchored to the button's `id`; no caller passes a native
  `title`. The helper alone falls back to one, for a button that states
  its key and has no `id` (a request card's Approve and Decline). A button
  that runs a command shows the command as its hint.
- **File links.** A file path that opens its file is `buildFileLinkSpan`,
  and the view's delegated click reads it with `fileLinkTarget`
  (`progress/formatters/htmlBuilders.ts`).
- **Page titles.** A page's one title is `pageTitleDeclarations`
  (`styles/commonViewStyles.ts`; `.page-title` in the desktop's light DOM).
- **Fact separators.** Facts on one line are joined by `joinFacts` when they
  are strings and by `factDot()` (`wa/factDot.ts`) when they are elements.
- **Disclosure toggles.** A button that opens a section passes `expanded`
  and names no icon: the helper draws the chevron, which turns while open.
- **Disclosures** (`wa-details`). One with no box takes `appearance="plain"`,
  and `.collapsible-quiet` for its header when it stands inside a page or a
  card; one with a box is `.panel-collapsible`. Web Awesome animates the
  body, so no rule here does.
- **Notices.** A failure, a warning or a hint with its answers is
  `renderNotice` (`wa/notice.ts`): the tone's icon, the words, and the
  actions beside them, or under them in a narrow view.
- **Icons and menus.** `waIcon()` uses a square canvas. Dropdown items reserve
  one icon width and share their padding and type in `controlStyles.ts`.
  Style the `wa-dropdown-item` host: it does not expose a `base` part.
  A menu of actions behind an icon button is `renderActionMenu`
  (`wa/actionMenu.ts`), which keeps the button's hint outside the menu.
  Empty button slots must not contribute space. A dropdown host uses
  `display: contents` by default; give it a box when placing it in a grid.
- **Fields** (`wa-input`, `wa-select`, `wa-textarea`, the composer) have
  one shape:
  - The same height as a button on the host.
  - `--control-radius`.
  - One focus treatment: the border takes the focus color and
    `--field-focus-halo` hugs it. There is never an offset outline ring. A
    field that is not a Web Awesome one (the composer card, the inline
    rename input) interpolates `fieldFocusDeclarations`
    (`styles/selectStyles.ts`).

  `.input-plain` is the only other skin. It is a search that owns a whole
  band (the command palette), with no box and no halo.

- **Shown on hover.** A control drawn only while its row is pointed at or
  focused rests at `opacity: var(--opacity-hover-reveal)`
  (`styles/litStyles.ts`), which a screen with nothing to hover sets to
  full. No component writes its own `@media (hover: none)`.
- **A filter over a list.** Focus stays in the field; its keydown is
  `handleFilterListKey` (`wa/keyActivation.ts`), and the field names the
  active row with `aria-activedescendant`.
- **Text shown whole.** Text that keeps its line breaks and wraps at the
  box's edge (a command, a person's message, a tool's output) interpolates
  `preservedTextDeclarations` (`styles/controlStyles.ts`), the counterpart
  of `truncateDeclarations`. No rule writes `word-break: break-word`, the
  deprecated spelling of the same wrap.
- **A row or chip that is a native button.** Its rule starts from
  `buttonResetDeclarations` and then states its own fill, colour and type
  size. A text area that grows with what is typed (the composer, a
  request's note) is `growingTextareaDeclarations` between the rule's own
  `--textarea-min-height` and `--textarea-max-height`.
- **Layout written once.** An icon's one-`em` square is
  `iconBoxDeclarations`; a column between a view's root and its scroller is
  `fillColumnDeclarations` (`styles/commonViewStyles.ts`).
- **Icons that point along the line.** `waIcon` and `iconGlyph` give the
  icons that point along the line (`arrow-right`, `chevron-left`,
  `chevron-right`) `.mirror-in-rtl` by name (`styles/controlStyles.ts`, in
  `buttonStyles`, so the component's sheet must include it), which turns
  them in a right-to-left view; no component adds the class or writes its
  own `:dir(rtl)` flip.
- **Drop targets.** A file drop zone takes `.is-drag-active` from its
  `FileDropController` and the one skin in `dropTargetStyles`
  (`styles/commonViewStyles.ts`); it never paints its own drag outline.
- **Settings rows.** A control on a Settings page sits in
  `renderSettingsRow` (`wa/settingsSection.ts`): label and help on the left,
  the control in the control slot. The toggle, number and choice rows build
  on it; a text field or select marked `.form-control-fill` takes the slot's
  share of the row. A section is `.settings-section` with its heading inside.
- **Few choices, all visible.** Two to four mutually exclusive options are a
  segmented `wa-radio-group` (`appearance="button"`), with the selected
  option's one-line description under it: `renderSettingsChoiceRow`
  (`wa/settingsSection.ts`), whose look is `.settings-choice`. A dropdown is for long
  or dynamic lists.

## Type scale

Five sizes, defined once in `styles/litStyles.ts` and the same on every host.
A host sets only the base (`--wa-font-size-m`); the rest are fractions of it.

| Token                 | At 13px | For                                        |
| --------------------- | ------- | ------------------------------------------ |
| `--font-size-caption` | 12      | captions, counts, times, tags, tooltips    |
| `--font-size`         | 13      | labels, controls, rows, help text          |
| `--font-size-reading` | 14      | conversation text, the composer, subheads  |
| `--font-size-heading` | 16      | section headings, the palette's search box |
| `--font-size-title`   | 20      | the one title of a page                    |

Two texts of one size are told apart by weight or by color, not by a sixth
size. `--font-size-icon` is the one size of an icon beside text. Code follows
the editor's size (`--wa-editor-font-size`).

Every conversation, launcher and request card shares one column,
`--conversation-width`. Running text inside it stops at 40em, about 75
characters; code, tables and diffs may use the whole column. Blocks of text
stand `--wa-space-s` apart, and a heading `--wa-space-l` from the text above
it (`styles/markdownStyles.ts`).

## Surfaces, corners, heights

One token per role, in `styles/litStyles.ts`. A host gives the values, never a
second name.

| Role                             | Token                                           |
| -------------------------------- | ----------------------------------------------- |
| Resting neutral fill             | `--control-fill`                                |
| Hover, selected or pressed       | `--surface-hover`, `--surface-selected`         |
| Quiet region (rail, code, strip) | `--wa-color-surface-lowered`                    |
| Seam between things              | `--color-border`                                |
| Edge of a field                  | `--wa-form-control-border-color`                |
| Corner of a chip or menu row     | `--border-radius`                               |
| Corner of a control, row or menu | `--control-radius`                              |
| Corner of a panel, card, dialog  | `--panel-radius`                                |
| Height of a control or row       | `--height-control`, `--height-control-compact`  |
| Shadow of what floats            | `--floating-shadow` (a dialog: `--wa-shadow-l`) |

The neutral fills are mixed from the text color, so every gray belongs to the
host's theme. A filled control has an outline only in high contrast.

## Rules

- **No per-component skin.** A control that needs a new look gets a skin or
  token here, never a local override (a hand-rolled focus ring, a hard-coded
  height).
- **One home per action** (AGENTS.md "UI anti-patterns"). Before adding a
  control, find the existing home of that action and cut the duplicate.
- **Help text is the exception.** A page title, a catalog row and a labelled
  control carry no line under them unless it says something the label and the
  control do not: a cost, a limit, a consequence, where data goes. One line.
- **Color says state.** The chrome is neutral: surfaces, borders and text
  come from the neutral steps. Color is for the one accent (what is
  focused, or the view's primary action), a status's tone, and the
  red text of an action that loses work. A new surface gets no color of its
  own.
- **Backing out is quiet.** Cancel, Close and Dismiss are `.btn-ghost` or
  `.btn-secondary`: no color and no shortcut hint, though Esc still works.
  `.is-danger` is only for an action that loses work: deleting what is
  stored, or discarding unsaved edits.
- **Feedback follows the wait.** A control that starts work is disabled at
  once, so a second click cannot send twice. What it shows next depends on
  how long the work takes: under 100 ms nothing; up to a second, only the
  disabled state; from one to three seconds, a spinner as well; longer, or
  in several steps, the step it is on. It keeps its width when its label or
  icon changes. A region waiting for its content is a different case: its
  `.loading-state` placeholder (`wa/emptyState.ts`), three `wa-skeleton`
  lines named by an `aria-label`, stays hidden for 200 ms, so content that
  is already there never flashes one.
- **Neighbours read as one design.** Two components a person meets in the
  same flow share their icons, their shortcut conventions and what Enter
  does. One differs only for a difference in its role; otherwise change
  both.
- **Words come from `copy/`.**
  - One name per concept across hosts.
  - No internal identifiers (run ids, camelCase agent names, "child") on
    the main surface.
  - A result word ("saved", "deleted", "verified", "skipped") is shown only
    from a result the code holds. While the work runs, the words name the
    work ("Saving…"), and no line says TeXRA did, decided or saw something
    it has no record of.
  - No filler: "please", "simply", "just", "successfully".
- **Keep files small.** New UI lands as its own component, not as growth in
  an already large file.
- **Inline templates stay on one line.** Lit keeps a template's whitespace,
  so a template whose text is inline (a label, a badge, a path) is written
  on one line under `// prettier-ignore`; indenting it across lines puts
  spaces into the rendered text.

## Desktop composition

- Use opaque surfaces: paper for content, a quiet neutral for navigation,
  and a raised surface for inputs. Shadows belong to overlays.
- Fields and labeled actions are 30px tall. Compact toolbar actions opt
  into `.is-compact` at 24px. Corners are 6px, 8px and 12px. Keep panel seams square; soften bounded controls and content.
- The toolbar opens Agent, Files and Terminal. Each is a dockable tab, alongside
  editors, previews, review and logs. The left rail owns project and task history.
  A project's New-task page says what has been happening there, and Search finds a
  past task in any open project; both order and group tasks by
  `ui/copy/taskHistory.ts`.
  Files opens a document in an adjacent group, preserving the explorer under the
  pointer. Terminal and logs default below documents. These are starting positions,
  not fixed regions: every group can split horizontally or vertically.
- Follow-up input has at least two lines above its action row. Controls stay
  visible and use the same sizes as the new-task composer.
- Native browser views render above DOM overlays. The desktop overlay tracker
  temporarily detaches them while a dropdown or dialog is open, then restores
  their bounds on close. Keep this behavior shared by all shell menus.
- Tooltips use explicit foreground/background tokens and no pointer arrow.
  Icon-only actions include a hidden text label inside the button so their
  inner native control is named, independently of the custom-element host.
- Hover changes the surface color without moving the control. Selection
  uses the neutral `--surface-selected` fill and a weight, underline, or state indicator.
- A dialog is `createOverlayDialog`
  (`packages/desktop/src/renderer/overlayDialog.ts`): Web Awesome draws its
  title and close button, and its buttons are slotted as `footer`.
- Settings use a vertical category rail on desktop, with Up/Down and
  Home/End navigation. The extension keeps its horizontal tabs.

## Desktop workspace composition

Dockview owns the recursive grid and serializes it per project. Content owners
retain their editor models, PTYs, browser views and conversation while tabs move.
The dock adapter maps all visual tokens to TeXRA; do not add a second palette.
Group menus offer splits and maximize/restore. Tab menus offer moves and closure;
dragging a tab to any group edge creates a split. Opening a new task reveals Agent
without replacing document groups. The Theme preference lives in Settings →
General → Appearance. All Electron verification uses isolated, offscreen
windows.
