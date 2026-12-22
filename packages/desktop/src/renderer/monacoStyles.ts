import { css } from 'lit';

// The widget typography and geometry of the editor and diff viewer, adopted
// by the document when the renderer imports this module.
//
// Monaco injects unlayered styles after loading. An adopted sheet cascades
// after them, so this geometry cannot depend on load order.
const { cssText } = css`
  /* Context menus may be portaled outside the editor's shadow/slot tree.
     Give those portals the same host palette as the editor theme adapter. */
  :root,
  :host,
  .monaco-component {
    --vscode-menu-background: var(--menu-background);
    --vscode-menu-foreground: var(--wa-color-text-normal);
    --vscode-menu-border: var(--menu-border);
    --vscode-menu-selectionBackground: var(--wa-color-brand-fill-quiet);
    --vscode-menu-selectionForeground: var(--wa-color-text-normal);
    --vscode-menu-separatorBackground: var(--color-border);
    --vscode-widget-shadow: var(--wa-color-surface-shadow);
    --vscode-editorHoverWidget-background: var(--menu-background);
    --vscode-editorHoverWidget-foreground: var(--wa-color-text-normal);
    --vscode-editorHoverWidget-border: var(--menu-border);
    /* Monaco also paints its outer context view and scroll wrapper. Without
       its geometry tokens those surfaces keep square corners around our menu. */
    --vscode-cornerRadius-small: var(--border-radius);
    --vscode-cornerRadius-medium: var(--control-radius);
    --vscode-cornerRadius-large: var(--control-radius);
    --vscode-strokeThickness: var(--border-thin);
    --vscode-shadow-lg: var(--floating-shadow);
  }

  .context-view.monaco-menu-container:has(.monaco-menu) {
    background: var(--menu-background);
    color: var(--wa-color-text-normal);
    border: var(--border-thin) solid var(--menu-border);
    border-radius: var(--control-radius);
    box-shadow: var(--floating-shadow);
    overflow: hidden;
  }

  .context-view.monaco-menu-container .monaco-menu {
    background: transparent;
    color: var(--wa-color-text-normal);
    border: 0;
    border-radius: 0;
  }

  /* Menu entries already expose their full names. Their duplicate hover
     labels can escape the menu and be clipped by the editor pane. */
  :root:has(.monaco-menu-container .monaco-menu) .workbench-hover {
    display: none;
  }

  .monaco-editor .margin-view-overlays .line-numbers {
    font-family: var(--font-family);
    font-size: var(--font-size-caption);
    font-variant-numeric: tabular-nums;
  }

  .monaco-editor .line-numbers.active-line-number {
    font-weight: var(--font-weight-medium);
  }

  .quick-input-widget,
  .monaco-editor .suggest-widget,
  .monaco-hover,
  .monaco-menu-container {
    font-family: var(--font-family);
    font-size: var(--font-size);
    /* The listbox's radius: a floating surface rounds as wa-select's does.
       The editor's hover keeps the tooltip radius, set below. */
    border-radius: var(--control-radius);
  }

  .quick-input-widget {
    border: var(--border-thin) solid var(--menu-border);
    box-shadow: var(--floating-shadow);
    max-width: calc(100vw - var(--wa-space-l));
    overflow: auto;
  }

  .monaco-hover {
    max-width: min(400px, calc(100vw - var(--wa-space-l)));
    overflow-wrap: anywhere;
  }

  /* Command descriptions are shown once, in the palette footer. */
  .quick-input-list .context-view:has(.workbench-hover) {
    display: none !important;
  }

  .texra-command-description {
    box-sizing: border-box;
    padding: var(--wa-space-xs);
    border-block-start: var(--border-thin) solid var(--color-border);
    font: inherit;
    line-height: var(--line-height-normal);
    color: var(--color-text-secondary);
    overflow-wrap: anywhere;
    max-height: 5lh;
    overflow: auto;
  }

  .monaco-resizable-hover,
  .monaco-editor .monaco-hover {
    border-radius: var(--wa-tooltip-border-radius);
  }

  .quick-input-widget .quick-input-header {
    padding: var(--wa-space-xs);
  }

  .quick-input-widget .monaco-inputbox {
    border-radius: var(--control-radius);
  }

  .quick-input-widget .monaco-inputbox > .ibwrapper > .input {
    font: inherit;
    min-height: var(--height-control-compact);
  }

  .quick-input-widget .monaco-inputbox.synthetic-focus {
    outline-width: var(--border-thin);
    outline-offset: 0;
  }

  .quick-input-widget .monaco-keybinding-key {
    font-family: var(--font-family);
    font-size: var(--font-size-caption);
    border-radius: var(--border-radius);
    box-shadow: none;
  }

  .monaco-editor .find-widget {
    border-radius: var(--control-radius);
    font-family: var(--font-family);
  }
`;

const sheet = new CSSStyleSheet();
sheet.replaceSync(cssText);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
