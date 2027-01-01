import '@ui/progress/components/ProjectFinder';
import type { SessionSurface } from '@ui/progress/sessionSurfaces';
import type { SettingsApp } from '@ui/settings/SettingsApp';
import { html, render } from 'lit';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import {
  renderSettingsChoiceRow,
  renderSettingsRow,
} from '@ui/wa/settingsSection';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { DESKTOP_LOCAL_COMMANDS } from '../shared/desktopCommandSurface';
import {
  DESKTOP_SHELL_COMMANDS,
  type DesktopUpdateMode,
  type DesktopUpdateStatus,
  type DesktopThemePreference,
} from '../shared/desktopShellMessages';
import { DESKTOP_SETTINGS_COMMAND } from '../shared/desktopSettingsMessages';

import { postToMain } from './messageRoutes';
import { desktopUpdateText } from './desktopUpdate';
import { createOverlayDialog } from './overlayDialog';
import { slackPrivacy } from './SlackTab';
import type { SlackPage } from '../shared/desktopSlackMessages';

interface DesktopSettingsDialog {
  open(tab?: SettingsTarget): void;
  receive(message: unknown): void;
  showUpdates(status: DesktopUpdateStatus): void;
  showSlack(page: typeof SlackPage.Type): void;
  /** Forget the old project's view, replacing it only if visible. */
  remount(): void;
}

function updateSettings({
  currentVersion,
  mode,
  canInstall,
  unavailable,
  update,
}: DesktopUpdateStatus) {
  const text = update && desktopUpdateText(update);
  return html`
    ${renderSettingsRow({
      label: `TeXRA ${currentVersion}`,
      help: text?.help,
      control: renderLabeledActionButton({
        text: text?.action ?? 'Check for updates…',
        kind: 'secondary',
        disabled: !!unavailable || update?.state === 'downloading',
        onClick: () =>
          postToMain({ command: DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES }),
      }),
    })}
    ${renderSettingsChoiceRow<DesktopUpdateMode>({
      label: 'Future updates',
      value: mode,
      unavailable,
      choices: [
        ...(canInstall
          ? [
              {
                value: 'auto' as const,
                label: 'Automatic',
                description:
                  'Check GitHub at startup and every six hours. Download updates in the background and install when you quit.',
              },
            ]
          : []),
        {
          value: 'notify',
          label: 'Notify only',
          description:
            'Check GitHub at startup and every six hours. Show available updates without downloading them.',
        },
        {
          value: 'off',
          label: 'Off',
          description: 'Check for updates only when you ask.',
        },
      ],
      onChange: (mode) =>
        postToMain({ command: DESKTOP_SHELL_COMMANDS.SET_UPDATE_MODE, mode }),
    })}
  `;
}

/**
 * Settings as a popup over the shell. The one `<settings-app>` is mounted on
 * first open and stays in the dialog afterwards, so its state survives
 * closing and reopening. Main serves settings per project, so a project
 * switch drops it, which ends its connection. The next visible
 * `<settings-app>` connects to the new project with no state, so no control
 * shows the previous project's values while the new ones load.
 */
export function createDesktopSettingsDialog(
  appRoot: HTMLElement,
  hooks: {
    /** The project the window shows, open or not. */
    sessionKey(): string;
    session(): SessionSurface | undefined;
    getTheme(): DesktopThemePreference;
    setTheme(theme: DesktopThemePreference): void;
  },
): DesktopSettingsDialog {
  const updates = document.createElement('section');
  updates.slot = 'updates';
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
    view.append(appearance, updates);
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
    const key = hooks.sessionKey();
    view.connect((message) =>
      postToMain({
        command: DESKTOP_SETTINGS_COMMAND,
        session: key,
        ...message,
      }),
    );
    return view;
  };

  const dialog = createOverlayDialog('desktop-settings-overlay', 'Settings');
  dialog.lightDismiss = true;
  dialog.append(content);
  appRoot.append(dialog);

  return {
    async open(tab) {
      if (!mounted) {
        await import('@ui/settings/SettingsApp');
        mounted ??= mount();
      }
      dialog.open = true;
      if (tab != null) mounted.show(tab);
    },
    receive: (message) => mounted?.receive(message),
    showUpdates: (status) => {
      render(updateSettings(status), updates);
    },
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
