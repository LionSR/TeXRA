import '@awesome.me/webawesome/dist/components/dialog/dialog.js';
import '@ui/progress/components/ProjectFinder';
import type { SessionSurface } from '@ui/progress/sessionSurfaces';
import type { SettingsApp } from '@ui/settings/SettingsApp';
import { render } from 'lit';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import { renderSettingsChoiceRow } from '@ui/wa/settingsSection';
import type { DesktopThemePreference } from '../shared/desktopShellMessages';

import { createOverlayDialog } from './overlayDialog';
import { slackPrivacy } from './SlackTab';
import type { SlackPage } from '../shared/desktopSlackMessages';

interface DesktopSettingsDialog {
  open(tab?: SettingsTarget): void;
  receive(message: unknown): void;
  showSlack(page: typeof SlackPage.Type): void;
  /** Forget the old project's view, replacing it only if visible. */
  remount(): void;
}

/**
 * Settings as a popup over the shell. The one `<settings-app>` is mounted on
 * first open and stays in the dialog afterwards, so its state survives
 * closing and reopening. Its settings IPC is per project, so a project switch
 * drops it. The next visible `<settings-app>` resets the
 * module-level settings state, and connecting posts the `webviewReady` the new
 * project's IPC answers with its snapshot, so no control shows the previous
 * project's values while that snapshot loads.
 */
export function createDesktopSettingsDialog(
  appRoot: HTMLElement,
  hooks: {
    session(): SessionSurface | undefined;
    getTheme(): DesktopThemePreference;
    setTheme(theme: DesktopThemePreference): void;
  },
): DesktopSettingsDialog {
  const content = document.createElement('div');
  content.classList.add('desktop-settings-content');
  let mounted: SettingsApp | undefined;
  const mount = (): SettingsApp => {
    const view = document.createElement('settings-app');
    view.setAttribute('data-desktop-view', 'settings');
    const appearance = document.createElement('section');
    appearance.slot = 'appearance';
    render(
      renderSettingsChoiceRow({
        label: 'Theme',
        description: 'Match your OS or pick a fixed appearance.',
        value: hooks.getTheme(),
        choices: [
          { value: 'system', label: 'System' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ],
        onChange: hooks.setTheme,
      }),
      appearance,
    );
    view.append(appearance);
    const slack = document.createElement('slack-tab');
    slack.slot = 'slack';
    const privacy = document.createElement('section');
    privacy.slot = 'privacy';
    render(slackPrivacy(), privacy);
    view.append(slack, privacy);
    const session = hooks.session();
    if (session) {
      const finder = document.createElement('project-finder');
      finder.slot = 'projects';
      finder.dataset.session = session.key;
      finder.read = () => session.host$.get()?.foundProjects;
      finder.addEventListener('host-request', (event) => {
        if (event.detail.kind === 'openFoundProjects') dialog.open = false;
      });
      view.append(finder);
    }
    content.replaceChildren(view);
    return view;
  };

  const { dialog } = createOverlayDialog({
    appRoot,
    prefix: 'desktop-settings',
    closeLabel: 'Close settings',
    title: 'Settings',
    content,
  });
  dialog.lightDismiss = true;

  return {
    async open(tab) {
      if (!mounted) {
        await import('@ui/settings/SettingsApp');
        mounted ??= mount();
      }
      dialog.open = true;
      if (tab != null)
        mounted.receive({ command: SETTINGS_VIEW_COMMANDS.SET_TAB, tab });
    },
    receive: (message) => mounted?.receive(message),
    showSlack: (page) => {
      const tab = mounted?.querySelector('slack-tab');
      if (tab) tab.page = page;
    },
    remount() {
      mounted = dialog.open ? mount() : undefined;
      if (!mounted) content.replaceChildren();
    },
  };
}
