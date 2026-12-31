# TeXRA design system

`packages/texra/src/ui/` is the one visual system all three hosts render from.
This page holds the rules; values and names live in the modules it points to.

## What the UI is for

The person follows the work and steps in. They do not supervise each step.

- **Trust the model.** Add no control that tunes or second-guesses what the model
  decides for itself: which tool, which model for a child, how hard to think. A
  request for a person is the exception, shown where the conversation ends.
- **Results first.** A finished turn shows its message, what changed and the
  answer. How it got there is one click away, and is then the work itself: the
  diff, the derivation, the source.
- **The next step is a choice.** A finished turn lists what to do next, the step the
  agent recommends first, and one press sends it. A new task starts the same way: the
  step recommended in each of the latest tasks, and one that maps the project. The
  person's input is the slowest part of the work, so writing a message is for what
  the list misses.
- **Answer a person's questions**: what is running, what needs me, what finished,
  what it costs, which plan pays. A failure they must act on is shown where it
  happened. Autonomy has one vocabulary, Ask / Auto-approve, and the run header
  shows a grant for as long as the run lives.

## Layers

1. **Palette**, per host. Desktop and the trace viewer share `--desktop-*`
   (`styles/standalonePalette.css`): cool neutral surfaces, neutral ink, blue as
   the one accent. The extension maps the VS Code theme
   (`packages/extension/src/common/styles/common.css`); inside someone's editor,
   native beats branded.
2. **Bridge**, `--wa-*`, set once per host. A component never reads a palette
   token.
3. **Semantic tokens** (`styles/litStyles.ts`): the names components use.
4. **Skins** (`styles/controlStyles.ts`, `styles/selectStyles.ts`): the only place
   a control's look is defined.
5. **Content surfaces** (`styles/surfaceStyles.ts`): panels, requests, messages
   and callouts share `--panel-*` geometry and `--message-gap`. Transcript frames
   use a trailing gap only, so margins do not stack across shadow roots.
6. **Canvas widgets**: xterm.js and Monaco cannot read a CSS token.
   `wa/cssTokenColor.ts` is the one reading of a token as a painted color. Do not
   override Monaco's colors with a second palette.

**The transcript reads as a conversation, not a log.** A person's message is a
bubble at the trailing edge, an answer is text on the page, and neither names its
author. A tool call or a thought is one unframed line that opens in place; only an
error with details keeps a frame. Consecutive finished calls read as one sentence,
and a finished turn's work stands behind "Worked for 1m 3s"
(`progress/turnLayout.ts`). A running turn and a running call stay open.

**A finished answer can show live pages** (`liveView/LiveView.ts`): any HTML, CSS and
JavaScript the model writes, as an `html live` fence or a file of the project. Nothing
else that renders Markdown draws one.

- A page runs in a sandboxed frame with an origin and a process of its own and no
  network. It reaches the app only by the messages `LiveView.ts` answers.
- Only the desktop app can close WebRTC and DNS to a page (`Connection-Allowlist`).
  Elsewhere a person lets each page read the project's files.
- The theme names in `liveView/pageDocument.ts` are also in the prompt (`LIVE_PAGES`
  in `packages/texra/src/tools/registry.ts`). Change the two together.
- A message names the pages used before it, in its own text, so the person sees what
  was sent. Add nothing to a message unseen.
- **An answer that is one page and nothing else takes the conversation's place**
  (`progress/windowPage.ts`), drawn as it is written. It stays while the run works on,
  until another page or an answer in words. There is no mode and nothing to turn on: the
  model decides by what it answers with, and the rows say which page it is.
- Under it is the message line alone. What the pointer rests on is shown there and goes
  with what the person types. A click in the page answers at once if the page is in the
  reply; one from a file only fills the message box, as anyone may have written the file.

## Use the helper

| For                                       | Use                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| The icon of an action                     | `ACTION_ICON` (`copy/actionIcons.ts`)                                     |
| The icon of a desktop command or view     | `desktopCommandIcon`, `WORKBENCH_KIND_META`                               |
| A status's tone, glyph, badge, words      | `toneVariant`, `statusGlyph`, `renderStatusBadge`, `copy/runStatus.ts`    |
| A failure, warning or hint with actions   | `renderNotice` (`wa/notice.ts`)                                           |
| A menu of actions behind an icon          | `renderActionMenu` (`wa/actionMenu.ts`)                                   |
| A row on a Settings page                  | `renderSettingsRow` (`wa/settingsSection.ts`)                             |
| Two to four exclusive choices             | `renderSettingsChoiceRow`; a dropdown only for long or dynamic lists      |
| A path that opens its file                | `buildFileLinkSpan` (`progress/formatters/htmlBuilders.ts`)               |
| Facts on one line                         | `joinFacts` for strings, `factDot()` for elements                         |
| A page's title                            | `pageTitleDeclarations` (`styles/commonViewStyles.ts`)                    |
| Text that keeps its line breaks           | `preservedTextDeclarations`; never `word-break: break-word`               |
| A row or chip that is a native button     | `buttonResetDeclarations`, then its own fill, color and size              |
| A text area that grows                    | `growingTextareaDeclarations`                                             |
| Focus on a field Web Awesome did not make | `fieldFocusDeclarations` (`styles/selectStyles.ts`)                       |
| A filter over a list                      | `handleFilterListKey` (`wa/keyActivation.ts`) and `aria-activedescendant` |
| A file drop zone                          | `FileDropController` and `dropTargetStyles`                               |
| A region waiting for content              | `.loading-state` (`wa/emptyState.ts`), hidden for its first 200 ms        |
| A desktop dialog                          | `createOverlayDialog`                                                     |

## Controls

- **Buttons.** `.btn-primary` is the one accent fill, at most one per view, the
  composer's send included. `.btn-secondary` is neutral, `.btn-ghost` is the usual
  one, `.is-link` is prose. `.is-row-content` lets the row around a ghost button
  own the hover fill.
- **Hints** are `tooltip`, anchored to the button's `id`; no caller passes a native
  `title`. A button that runs a command shows the command. An icon-only button has
  a hidden text label inside it.
- **Going somewhere inside TeXRA** never draws the open-outside icon.
- **A button that opens a section** passes `expanded` and names no icon.
- **Disclosures** (`wa-details`) take `appearance="plain"` when they have no box,
  with `.collapsible-quiet` for the header inside a page or card, and
  `.panel-collapsible` when they do. Web Awesome animates the body; no rule here
  does.
- **Dropdowns.** Style the `wa-dropdown-item` host: it exposes no `base` part. A
  dropdown host is `display: contents`; give it a box when it sits in a grid.
- **Fields** are as tall as a button, with `--control-radius` and one focus
  treatment: the border takes the focus color and `--field-focus-halo` hugs it.
  Never an offset ring. `.input-plain`, for a search that owns a whole band, is the
  only other skin.
- **Shown on hover** rests at `opacity: var(--opacity-hover-reveal)`. No component
  writes its own `@media (hover: none)`, and `waIcon` mirrors arrows in a
  right-to-left view by itself.

## Type, space, surfaces

Five sizes (`styles/litStyles.ts`), fractions of the host's `--wa-font-size-m`:

| Token                 | At 13px | For                                       |
| --------------------- | ------- | ----------------------------------------- |
| `--font-size-caption` | 12      | captions, counts, times, tags, tooltips   |
| `--font-size`         | 13      | labels, controls, rows, help text         |
| `--font-size-reading` | 14      | conversation text, the composer, subheads |
| `--font-size-heading` | 16      | section headings, the palette's search    |
| `--font-size-title`   | 20      | the one title of a page                   |

Tell two texts of one size apart by weight or color, not a sixth size. Code follows
`--wa-editor-font-size`. Conversations, launchers and request cards share
`--conversation-width`; running text, there and in Settings, stops at `--text-measure`,
code and tables do not.

A heading is never smaller than its text, and stands closer to it than to what comes
before. `designTokens` balances headings and keeps a paragraph from ending on one word.

| Role                             | Token                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| Resting fill                     | `--control-fill`                                                                     |
| Hover; selected or pressed       | `--surface-hover`; `--surface-selected`                                              |
| Quiet region (rail, code, strip) | `--wa-color-surface-lowered`                                                         |
| Line between things              | `--color-border`                                                                     |
| Edge of a field                  | `--wa-form-control-border-color`                                                     |
| Corner: chip or menu row         | `--border-radius`                                                                    |
| Corner: control, row or menu     | `--control-radius`                                                                   |
| Corner: panel, card, dialog      | `--panel-radius`                                                                     |
| Height of a control or row       | `--height-control`, `--height-control-compact`                                       |
| What floats (menu, popover, tip) | `--menu-background`, `--menu-border`, `--floating-shadow`; a dialog: `--wa-shadow-l` |

A filled control has an outline only in high contrast.

## Rules

- **No per-component skin.** A new look is a skin or token here, never a local
  override.
- **One home per action** (`AGENTS.md` "UI anti-patterns").
- **Help text is the exception.** A line under a label must say what the label and
  the control do not: a cost, a limit, a consequence, where data goes.
- **Color says state.** The chrome is neutral. Color is for the accent, a status's
  tone, and the red text of an action that loses work (`.is-danger`: deleting what
  is stored, discarding unsaved edits).
- **Backing out is quiet.** Cancel, Close and Dismiss are ghost or secondary, with
  no shortcut hint, though Esc works.
- **Feedback follows the wait.** A control that starts work is disabled at once.
  Under a second show nothing more; up to three, a spinner; longer, the step it is
  on. It keeps its width when its label changes.
- **Neighbors read as one design**: the same icons, shortcuts and meaning of Enter,
  unless their role differs.
- **Words come from `copy/`.** One name per concept on every host. No run ids,
  camelCase agent names or "child". A result word ("saved", "verified") only from
  a result the code holds; while work runs, name the work ("Saving…"). No "please",
  "simply", "just", "successfully".
- **Inline templates stay on one line**, under `// prettier-ignore`: Lit keeps the
  whitespace, so indenting one puts spaces in the text.

## Desktop

- Opaque surfaces: paper for content, a quiet neutral for navigation, raised for
  inputs. Shadows belong to overlays. Panel seams are square.
- Hover changes the color and never moves the control. Selection is
  `--surface-selected` plus a weight, underline or indicator.
- The left rail owns project and task history. A project's New-task page says what
  has been happening there, and Search finds a past task in any open project; both
  order and group tasks by `copy/taskHistory.ts`. Agent, Files, Terminal, editors,
  previews, review and logs are tabs in a grid that Dockview owns and saves per
  project. Where they open is a starting position, not a fixed region. A new task
  reveals Agent without replacing the others. Moving a tab keeps its content's
  state: the owner of an editor, PTY or browser view holds it, not the grid.
- Native browser views draw above DOM overlays, so the overlay tracker detaches
  them while a menu or dialog is open. Every shell menu goes through it.
- Settings use a vertical category rail with Up/Down and Home/End; the extension
  keeps horizontal tabs.
- Electron checks run in isolated, offscreen windows.
