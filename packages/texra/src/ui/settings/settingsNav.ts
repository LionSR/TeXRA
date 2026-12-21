/**
 * Settings navigation: grouped pages in the desktop sidebar, a page strip
 * in the extension, and section tabs beside the current page's content.
 * Pages and sections retain their IPC addresses (`page` or `page/section`).
 */

import {
  SETTINGS_PAGE_SECTIONS,
  SETTINGS_TAB_ORDER,
  type SettingsSectionName,
  type SettingsTabPanelName,
} from '@texra/shared/settingsView/settingsTarget';
import type { IconName } from '@ui/wa/iconNames';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { PLUGINS_PAGE } from '@ui/copy/plugins';

interface SettingsSectionEntry {
  readonly section: SettingsSectionName;
  readonly label: string;
}

export interface SettingsNavEntry {
  /** Panel name — the addressing key the nav and e2e selectors share. */
  readonly panel: SettingsTabPanelName;
  readonly icon: IconName;
  readonly label: string;
  readonly group: 'Preferences' | 'AI' | 'Tools';
  readonly description: string;
  /** Sub-tabs in display order; empty for a single-section page. */
  readonly sections: readonly SettingsSectionEntry[];
}

/**
 * Per-panel nav metadata. The mapped type makes an appended tab, or an
 * appended section, a compile error until it has a label.
 */
const SETTINGS_TAB_METADATA: {
  [P in SettingsTabPanelName]: Omit<SettingsNavEntry, 'panel' | 'sections'> & {
    readonly sections: Readonly<Record<SettingsSectionName<P>, string>>;
  };
} = {
  projects: {
    group: 'Preferences',
    icon: ACTION_ICON.openProject,
    label: 'Projects',
    description:
      'Open existing folders in TeXRA. Your conversations stay in their original apps.',
    sections: {},
  },
  models: {
    group: 'AI',
    icon: 'server',
    label: 'Models',
    description:
      'Connect a subscription or API key, then choose which models appear.',
    sections: {
      subscriptions: 'Subscriptions',
      keys: 'API keys',
      models: 'Models',
    },
  },
  agents: {
    group: 'AI',
    icon: 'robot',
    label: 'Agents',
    description: 'Choose the skills your tasks can use and how agents run.',
    sections: {
      skills: 'Skills',
      advanced: 'Advanced',
    },
  },
  plugins: {
    group: 'Tools',
    icon: 'cube',
    label: 'Plugins',
    description: PLUGINS_PAGE.description,
    sections: {},
  },
  slack: {
    group: 'Tools',
    icon: 'brand-slack',
    label: 'Slack',
    description: 'Talk to Bot from Slack with the model you choose in TeXRA.',
    sections: {},
  },
  latex: {
    group: 'Tools',
    icon: 'file-code',
    label: 'LaTeX',
    description: 'Check dependencies and tune compile and diff behavior.',
    sections: {
      dependencies: 'Dependencies',
      compile: 'Compile & diff',
      vscode: 'VS Code settings',
    },
  },
  memory: {
    group: 'AI',
    icon: 'database',
    label: 'Memory',
    description: 'Control and inspect the memories TeXRA keeps across tasks.',
    sections: {},
  },
  general: {
    group: 'Preferences',
    icon: 'gear',
    label: 'General',
    description: 'Application behavior, privacy, and Git preferences.',
    sections: {
      appearance: 'Appearance',
      approval: 'Approval',
      privacy: 'Privacy',
      git: 'Git',
    },
  },
};

/** Navigation pages in display order, each with its sub-tabs in order. */
export const SETTINGS_NAV_ENTRIES: readonly SettingsNavEntry[] = Object.freeze(
  SETTINGS_TAB_ORDER.map((panel) => {
    const { sections, ...meta } = SETTINGS_TAB_METADATA[panel];
    const labels: Readonly<Record<string, string>> = sections;
    return Object.freeze({
      panel,
      ...meta,
      sections: Object.freeze(
        SETTINGS_PAGE_SECTIONS[panel].map((section) =>
          Object.freeze({ section, label: labels[section] }),
        ),
      ),
    });
  }),
);
