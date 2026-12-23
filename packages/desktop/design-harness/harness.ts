// Design harness: renders the proposed shell layouts with the real TeXRA
// components (run-tabs, run-header, session-composer) and Web Awesome
// controls on fixture data. Its screenshots (shoot.mjs) feed the design canvas.
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';
import '../src/renderer/styles.css';
import '@ui/styles/documentStyles';
import '../src/renderer/desktopShell.css';
import '@ui/wa';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/tab-group/tab-group.js';
import '@awesome.me/webawesome/dist/components/tab/tab.js';
import '@awesome.me/webawesome/dist/components/tab-panel/tab-panel.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/divider/divider.js';
// The components only: the progress entry mounts a live session, which the
// harness replaces with fixtures.
import '@ui/progress/ProgressApp';
import { html, render, type TemplateResult } from 'lit';

import { desktopScenes } from './scenes/desktop';
import { extensionScenes } from './scenes/extension';
import { personalAgentScenes } from './scenes/personalAgent';
import { settingsScenes } from './scenes/settings';
import { siteScenes } from './scenes/site';

// ── styles for the harness chrome (tokens only; components bring their own) ──
const style = html`<style>
  body {
    margin: 0;
    background: var(--wa-color-surface-lowered);
  }
  #app {
    padding: 24px;
    display: grid;
    place-items: start;
  }

  /* extension frame: VS Code Light Modern surface, system font */
  .h-ext {
    position: relative;
    width: 420px;
    height: 760px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--wa-color-surface-default);
    color: var(--wa-color-text-normal);
    font-family:
      -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
    font-size: 13px;
    border: 1px solid var(--color-border);
  }
  .h-vscode-strip {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 34px;
    padding: 0 12px;
    border-bottom: 1px solid var(--color-border);
    background: var(--wa-color-surface-lowered);
    color: var(--wa-color-text-quiet);
  }
  .h-vscode-strip .active {
    padding: 3px 8px;
    border-radius: 5px;
    background: var(--color-border);
    color: var(--wa-color-text-normal);
  }

  .h-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
  }

  /* desktop frame: the real shell classes from desktopShell.css */
  .h-desktop {
    display: grid;
    grid-template-columns: 288px minmax(0, 1fr) 240px;
    width: 1280px;
    height: 800px;
    overflow: hidden;
    background: var(--wa-color-surface-default);
    color: var(--wa-color-text-normal);
    border: 1px solid var(--color-border);
  }

  .h-conv-col {
    width: min(760px, 100%);
    margin: 0 auto;
    overflow: hidden;
    padding: 12px 0 0;
  }

  .h-dock {
    width: min(760px, 100%);
    margin: 0 auto;
    padding: 12px 0 18px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .h-ext-wide {
    width: 1100px;
  }
</style>`;

const scenes: Record<string, () => TemplateResult> = {
  ...extensionScenes,
  ...desktopScenes,
  ...settingsScenes,
  ...personalAgentScenes,
  ...siteScenes,
};
// shoot.mjs reads the scene list from here.
document.documentElement.dataset.scenes = Object.keys(scenes).join(',');
const name = new URLSearchParams(location.search).get('scene') ?? 'ext-session';
const scene = scenes[name];
if (!scene) throw new Error(`No scene is named ${name}.`);
render(html`${style}${scene()}`, document.getElementById('app')!);
