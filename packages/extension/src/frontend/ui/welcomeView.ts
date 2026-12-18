import { Effect } from 'effect';
import * as vscode from 'vscode';

import type { ScopedFork } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import type { CommandId } from '@texra/shared/commands/catalog';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { MAIN_VIEW_ID } from '@frontend/ui/mainView';
import { TEXRA_SITE_URL } from '@ui/copy/guide';
import {
  GETTING_STARTED_ACTION_PRESENTATION,
  ONBOARDING_OPEN_WALKTHROUGH,
  TEXRA_TAGLINE,
  WELCOME_TITLE,
} from '@ui/copy/onboarding';
import { TEXRA_MARK_COLORS, TEXRA_MARK_SVG } from '@ui/copy/texraMark';

/**
 * No-workspace provider for `texra.mainView`. Keeping the same view id across
 * workspace states is required for VS Code to persist the user's chosen
 * location (e.g. auxiliary sidebar) — splitting into a separate welcome view
 * id caused the aux-bar position to be lost between sessions. Reloads the
 * window once a single folder is opened so the full activation path runs.
 * It asks for a folder only: the credential is asked once, by the
 * welcome page the TeXRA panel shows when the folder opens.
 */
class WelcomeWebviewProvider implements vscode.WebviewViewProvider {
  resolveWebviewView(webviewView: vscode.WebviewView): void {
    // No script: the webview host frame handles the command links.
    webviewView.webview.options = { enableCommandUris: true };
    webviewView.webview.html = renderWelcomeHtml();
  }
}

function renderWelcomeHtml(): string {
  const openFolder = 'command:workbench.action.files.openFolder';
  const cloneRepo = 'command:git.clone';
  const createSample = `command:${'texra.createSampleProject' satisfies CommandId}`;
  const openWalkthrough = `command:${'texra.openGettingStarted' satisfies CommandId}`;

  return /* html */ `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'unsafe-inline';"
  />
  <style>
    /* The welcome page's bands (the TeXRA panel's first-run page, once a
       folder is open), restated over the editor's own tokens: this view
       runs no script, so it cannot mount that page. */
    body {
      font-family: var(--vscode-font-family, ui-sans-serif, system-ui, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      color: var(--vscode-foreground);
      background: transparent;
      padding: 20px 16px;
      line-height: 1.5;
    }
    .mark {
      display: block;
      height: 40px;
      margin-bottom: 12px;
      --texra-mark-brace: ${TEXRA_MARK_COLORS.light.brace};
      --texra-mark-letter: ${TEXRA_MARK_COLORS.light.letter};
    }
    .mark svg { display: block; height: 100%; }
    .vscode-dark .mark,
    .vscode-high-contrast:not(.vscode-high-contrast-light) .mark {
      --texra-mark-brace: ${TEXRA_MARK_COLORS.dark.brace};
      --texra-mark-letter: ${TEXRA_MARK_COLORS.dark.letter};
    }
    h1 {
      margin: 0 0 4px;
      font-size: 1.5em;
      font-weight: 600;
      line-height: 1.25;
    }
    p { margin: 0; }
    .quiet { color: var(--vscode-descriptionForeground); }
    .bands {
      margin-top: 20px;
      border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
    }
    .band {
      padding: 8px 0;
      border-bottom: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
    }
    .band-name {
      margin: 0;
      font-size: 0.9em;
      font-weight: 400;
      line-height: 2.4;
      color: var(--vscode-descriptionForeground);
    }
    .row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 36px;
      padding: 2px 0;
    }
    .row-text { flex: 1; min-width: 0; }
    .row-name { display: block; font-weight: 500; }
    .row-detail {
      display: block;
      font-size: 0.9em;
      color: var(--vscode-descriptionForeground);
    }
    a {
      color: var(--vscode-textLink-foreground);
      text-decoration: none;
    }
    a:hover {
      color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground));
      text-decoration: underline;
    }
    .button {
      flex: none;
      border: 1px solid var(--vscode-button-border, transparent);
      border-radius: 4px;
      padding: 4px 10px;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
    }
    .button:hover {
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-hoverBackground);
      text-decoration: none;
    }
    .secondary {
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryBackground);
    }
    .secondary:hover {
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .footer {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 12px;
      margin-top: 16px;
    }
  </style>
</head>
<body>
  <span class="mark">${TEXRA_MARK_SVG}</span>
  <h1>${WELCOME_TITLE}</h1>
  <p class="quiet">${TEXRA_TAGLINE}</p>
  <div class="bands">
    <section class="band" aria-labelledby="welcome-projects">
      <h2 id="welcome-projects" class="band-name">Projects</h2>
      <div class="row">
        <span class="row-text">
          <span class="row-name">Open a project folder</span>
          <span class="row-detail">One folder at a time</span>
        </span>
        <a class="button" href="${openFolder}">Open folder</a>
      </div>
      <div class="row">
        <span class="row-text">
          <span class="row-name">Start from a sample</span>
          <span class="row-detail">A short paper to try TeXRA on</span>
        </span>
        <a class="button secondary" href="${createSample}">${GETTING_STARTED_ACTION_PRESENTATION.createSampleProject.label}</a>
      </div>
      <div class="row">
        <span class="row-text">
          <span class="row-name">Clone a repository</span>
        </span>
        <a class="button secondary" href="${cloneRepo}">Clone</a>
      </div>
    </section>
    <section class="band" aria-labelledby="welcome-models">
      <h2 id="welcome-models" class="band-name">Models</h2>
      <div class="row">
        <span class="row-text">
          <span class="row-detail">Once a folder is open, this panel lists the models you can use, offers the ways to connect one, and starts the setup assistant.</span>
        </span>
      </div>
    </section>
  </div>
  <div class="footer">
    <a href="${openWalkthrough}">${ONBOARDING_OPEN_WALKTHROUGH.label}</a>
    <a href="${TEXRA_SITE_URL}">Read docs</a>
  </div>
</body>
</html>`;
}

export function registerWelcomeView(
  context: vscode.ExtensionContext,
  /** The activation's run function: a folder opened after deactivation
   *  reloads nothing. */
  fork: ScopedFork<never>,
): void {
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      MAIN_VIEW_ID,
      new WelcomeWebviewProvider(),
    ),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      if (vscode.workspace.workspaceFolders?.length === 1) {
        // A failed reload leaves the window as it is: say so in the log,
        // where a user asking why the panel did not open would look.
        fork(
          executeVscodeCommand('workbench.action.reloadWindow').pipe(
            Effect.catch((error) =>
              Effect.logWarning(
                `Could not reload the window into the opened folder: ${error.message}`,
              ),
            ),
            withLogChannel('WelcomeView'),
          ),
        );
      }
    }),
  );
}
