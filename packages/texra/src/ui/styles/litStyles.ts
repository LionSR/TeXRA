import { css, unsafeCSS, type CSSResult } from 'lit';
import { TEXRA_MARK_COLORS } from '@ui/copy/texraMark';

/**
 * The one definition of the semantic tokens every host renders with. It
 * matches `:root` as well as `:host`, so a host adopts it once on its
 * document for light DOM and every component adopts it for its shadow root;
 * hosts set only the `--wa-*` inputs and colors these read.
 */
export const designTokens: CSSResult = css`
  :root,
  :host {
    /* Text colors. Metadata is still text: secondary is the host's readable
       secondary foreground, never primary text faded below normal-text
       contrast. */
    --color-text-secondary: var(--wa-color-text-quiet);
    --color-text-link: var(--wa-color-text-link);
    --color-text-link-active: var(--wa-color-text-link-active);

    /* The TeXRA mark on the startup and welcome screens. */
    --texra-mark-brace: light-dark(
      ${unsafeCSS(TEXRA_MARK_COLORS.light.brace)},
      ${unsafeCSS(TEXRA_MARK_COLORS.dark.brace)}
    );
    --texra-mark-letter: light-dark(
      ${unsafeCSS(TEXRA_MARK_COLORS.light.letter)},
      ${unsafeCSS(TEXRA_MARK_COLORS.dark.letter)}
    );

    /* Background colors */
    --color-bg-secondary: var(--wa-color-surface-lowered);

    /* Border colors */
    --color-border: var(--wa-color-surface-border);

    /* Status colors */
    --color-success: var(--wa-color-success-on-quiet);
    --color-error: var(--wa-color-danger-on-quiet);
    --color-warning: var(--wa-color-warning-on-quiet);
    --color-info: var(--wa-color-chart-blue);
    --color-added: var(--wa-color-chart-green);
    --color-removed: var(--wa-color-chart-red);

    /* Diff foreground colors (added/removed/modified lines in tool diffs). */
    --color-diff-added: var(--wa-color-git-added);
    --color-diff-removed: var(--wa-color-git-deleted);
    --color-diff-modified: var(--wa-color-git-modified);

    /* Component aliases */
    --background-color: var(--color-bg-secondary);

    /* Typography */
    --font-family: var(--wa-font-family-body);
    --font-weight-normal: var(--wa-font-weight-normal);
    --font-weight-medium: 500;
    --font-weight-semibold: 600;

    /* The type scale: five sizes named by what the text is for, the same on
       every host. They are whole pixels at the 13px default and follow the
       host's own size (VS Code's font setting). Weight and color tell apart
       two texts of one size; there is no size between two steps. */
    --font-size-caption: calc(var(--font-size) * 12 / 13);
    --font-size: var(--wa-font-size-m);
    --font-size-reading: calc(var(--font-size) * 14 / 13);
    --font-size-heading: calc(var(--font-size) * 16 / 13);
    --font-size-title: calc(var(--font-size) * 20 / 13);
    /* An icon beside text of any of the first three sizes. */
    --font-size-icon: var(--font-size-reading);
    /* Web Awesome's own parts read these two. */
    --wa-font-size-s: var(--font-size);
    --wa-font-size-xs: var(--font-size-caption);
    --line-height-tight: 1;
    --line-height-heading: 1.25;
    --line-height-normal: 1.5;
    /* Text read at --font-size-reading: a person's message and a model's
       answer. */
    --line-height-reading: 1.6;

    /* Both hosts supply the radius scale; do not introduce local fallbacks. */
    --border-radius: var(--wa-border-radius-s);
    --border-radius-medium: var(--wa-border-radius-m);
    --border-radius-large: var(--wa-border-radius-l);

    /* Heights. Also host-overridable: the desktop app runs roomier controls
       than a sidebar-width editor panel can afford. */
    --height-control: var(--wa-height-control, 24px);
    --height-control-compact: var(--wa-height-control-compact, 22px);
    /* Shared height for the Progress view's pane headers — the conversation
       header and the run-tabs rail header pin to this so the two panes
       start their content at the same baseline (and match the desktop rail). */
    --height-header: var(--wa-height-header, 34px);
    --height-button: var(--wa-height-button, 30px);

    /* Borders */
    --border-thin: 1px;
    --border-medium: 2px;

    /* Stacking, for the layers that recur across surfaces: a sticky header
       or footer over its own scroller, and a bar or cue pinned over the
       content beside it. Drawers and dialogs open in the top layer and need
       none. A local "above my sibling" 1 inside one component stays a
       literal. */
    --layer-sticky: 1;
    --layer-pinned: 2;

    /* State overlays. Hover and selected (a pressed control wears it too)
       are the text color at a low alpha on a background-color-only
       transition: never a new hue, a border or movement. Mixing from the ink
       keeps the overlay in the neutral family of whatever theme it is on, and
       translucency makes one token correct on every surface step. */
    --surface-hover: color-mix(
      in srgb,
      var(--wa-color-text-normal) 6%,
      transparent
    );
    --surface-selected: color-mix(
      in srgb,
      var(--wa-color-text-normal) 10%,
      transparent
    );

    /* Floating surfaces: a menu, popover, listbox, tooltip or dialog. Each
       is the host's menu fill inside its menu border, under one of the
       --wa-shadow-* steps and this top-edge highlight, which only a host
       with a dark palette of its own draws. */
    --menu-background: var(
      --wa-color-menu-background,
      var(--wa-color-surface-default)
    );
    --menu-border: var(--wa-color-menu-border, var(--wa-color-surface-border));
    --surface-edge-highlight: var(
      --wa-surface-edge-highlight,
      inset 0 0 0 0 transparent
    );

    /* Seams. Alpha hairlines for the places a border is load-bearing (settings
       rows, code blocks, inputs); large regions separate by a background step
       instead. */
    --border-hairline: color-mix(
      in srgb,
      var(--wa-color-text-normal) 10%,
      transparent
    );
    --border-hairline-strong: color-mix(
      in srgb,
      var(--wa-color-text-normal) 15%,
      transparent
    );

    /* Control geometry, consumed by controlStyles.ts.

       The host-varying steps read a --wa-* bridge token with the desktop
       value as the fallback, the same shape as --height-control above. A bare
       value here would be unreachable by a host: :host beats an inherited
       :root declaration for the whole shadow subtree, and these webviews are
       a single Lit root, so a host that wants tighter chrome has to be able to
       reach in. Only the steps that actually differ per host take the
       indirection. */
    --control-size-s: var(--wa-control-size-s, 24px);
    --control-size-m: var(--wa-control-size-m, 28px);
    --control-size-l: var(--wa-control-size-l, 32px);
    --control-padding-inline: var(--wa-control-padding-inline, 6px);
    /* The field (input, select, textarea, composer): one radius and one focus
       treatment everywhere. Focus colors the border and adds a halo inside
       the field's own footprint; the extension keeps a 1px ring, the desktop
       a soft wider one. */
    --field-radius: var(--wa-form-control-border-radius, var(--border-radius));
    --field-focus-halo: var(
      --wa-field-focus-halo,
      0 0 0 1px var(--wa-color-focus)
    );
    /* Transparent, except where a VS Code theme outlines its buttons (high
       contrast), whose fills are too faint to give a control its shape. */
    --control-outline: var(--wa-color-brand-border-loud);
    --control-fill: color-mix(
      in srgb,
      var(--wa-color-text-normal) 7%,
      transparent
    );
    --control-fill-hover: color-mix(
      in srgb,
      var(--wa-color-text-normal) 9%,
      transparent
    );
    --row-height: var(--wa-row-height, 36px);
    --row-radius: var(--border-radius-medium);
    --row-padding: var(--wa-row-padding, 6px 10px);
    /* One reading measure for the transcript, its requests and notices, and
       the gutter beside it. A view sets the --wa-* input on its host (the
       embedded conversation, a narrow one); every shadow root under it
       reads the same pair. */
    --conversation-width: var(--wa-conversation-width, 760px);
    --conversation-gutter: var(--wa-conversation-gutter, var(--wa-space-m));
    /* One density contract for content panels, independent of their contents. */
    --panel-padding-inline: var(--wa-space-s);
    --panel-padding-block: var(--wa-space-xs);
    --panel-gap: var(--wa-space-2xs);
    --panel-radius: var(--border-radius-large);
    --panel-background: var(--wa-color-surface-lowered);
    --message-gap: var(--wa-space-s);
    /* Not host-varying, deliberately: one ring width everywhere. A 1px ring is
       the kind of thing that reads as tidy and fails a low-vision user. */
    --focus-ring-width: 2px;
    --focus-ring-offset: 2px;
    --textarea-h-m: 6rem;

    /* Opacity levels */
    --opacity-full: 1;
    /* Where a control shown on hover or focus rests. A screen with nothing
       to hover (touch) always draws it: see the media query below. */
    --opacity-hover-reveal: 0;

    /* Motion. One easing, two durations; only paint and compositing
       properties are transitioned: background-color, border-color, color,
       box-shadow, opacity, filter and transform. */
    --transition-ease: cubic-bezier(0.2, 0, 0, 1);
    --transition-fast: var(--wa-transition-fast, 120ms) var(--transition-ease);
    --transition-normal: var(--wa-transition-normal, 180ms)
      var(--transition-ease);

    /* Letter spacing. Caps for uppercase labels/badges, tight for display type
       (em scales with font-size). */
    --letter-spacing-caps: 0.06em;
    --letter-spacing-tight: -0.005em;
  }

  /* Match text selection to the host editor theme instead of the browser
     default. ::selection does not pierce shadow roots, so this ships with the
     token sheet every component adopts. */
  ::selection {
    background-color: var(--wa-color-editor-selection);
  }

  /* The desktop window has no title bar, so its header rows are drag
     regions, and Electron hands a real click over one to the window, not
     the page. The drag value is inherited, through shadow roots too, so a
     control or a dropdown's menu inside a header is dead to the mouse
     unless it says no-drag itself. A dialog opened from elsewhere can still
     overlap a header, so it opts out as well. Outside Electron the property
     is ignored. */
  button,
  input,
  textarea,
  select,
  a[href],
  wa-button,
  wa-input,
  wa-textarea,
  wa-select,
  wa-checkbox,
  wa-switch,
  wa-tag,
  wa-badge,
  wa-dropdown,
  wa-dialog::part(dialog),
  wa-drawer::part(dialog) {
    -webkit-app-region: no-drag;
  }

  /* Web Awesome keeps the internal dialog flex box until its host updates.
     Hide it when the browser closes it so returning focus skips a layout. */
  wa-dialog::part(dialog):not(:open),
  wa-drawer::part(dialog):not(:open) {
    display: none;
  }

  .icon-glyph {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    vertical-align: -0.125em;
    width: 1.25em;
    min-width: 1.25em;
    height: 1.25em;
    min-height: 1.25em;
  }
  .icon-glyph > svg {
    height: 1em;
    width: auto;
    overflow: visible;
  }

  /* Tooltip text must never inherit a selected row's accent foreground. */
  wa-tooltip,
  wa-tooltip::part(body) {
    color: var(--wa-tooltip-content-color);
    font-size: var(--font-size-caption);
    font-weight: var(--font-weight-normal);
    line-height: var(--line-height-normal);
  }

  wa-tooltip::part(body) {
    box-shadow: var(--wa-shadow-s), var(--surface-edge-highlight);
  }

  /* Nothing hovers on a touch screen, so a control shown on hover is
     always drawn there. */
  @media (hover: none) {
    :root,
    :host {
      --opacity-hover-reveal: var(--opacity-full);
    }
  }

  /* Honor the OS-level reduced-motion preference inside every shadow root
     that adopts the token sheet: collapse animations and transitions to a
     single imperceptible frame instead of removing end states. */
  @media (prefers-reduced-motion: reduce) {
    /* Even a zero-duration animation restyles every row in the dialog. */
    wa-dialog::part(dialog),
    wa-drawer::part(dialog) {
      animation: none;
    }

    *,
    *::before,
    *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
`;
