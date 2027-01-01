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
    sections: {},
  },
  models: {
    group: 'AI',
    icon: 'server',
    label: 'Models',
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
    sections: {
      skills: 'Skills',
      advanced: 'Advanced',
    },
  },
  plugins: {
    group: 'Tools',
    icon: 'cube',
    label: 'Plugins',
    sections: {},
  },
  slack: {
    group: 'Tools',
    icon: 'brand-slack',
    label: 'Slack',
    sections: {},
  },
  latex: {
    group: 'Tools',
    icon: 'file-code',
    label: 'LaTeX',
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
    sections: {},
  },
  general: {
    group: 'Preferences',
    icon: 'gear',
    label: 'General',
    sections: {
      appearance: 'Appearance',
      approval: 'Approval',
      privacy: 'Privacy',
      updates: 'Updates',
      git: 'Git',
    },
  },
};

const SECTION_ORDER: {
  readonly [P in SettingsTabPanelName]: readonly SettingsSectionName<P>[];
} = SETTINGS_PAGE_SECTIONS;

function navEntry<P extends SettingsTabPanelName>(panel: P): SettingsNavEntry {
  const { sections, ...meta } = SETTINGS_TAB_METADATA[panel];
  return Object.freeze({
    panel,
    ...meta,
    sections: Object.freeze(
      SECTION_ORDER[panel].map((section) =>
        Object.freeze({ section, label: sections[section] }),
      ),
    ),
  });
}

/** Navigation pages in display order, each with its sub-tabs in order. */
export const SETTINGS_NAV_ENTRIES: readonly SettingsNavEntry[] = Object.freeze(
  SETTINGS_TAB_ORDER.map((panel) => navEntry(panel)),
);
