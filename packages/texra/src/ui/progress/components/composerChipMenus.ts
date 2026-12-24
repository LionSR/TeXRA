// Third-party imports
import type { TemplateResult } from 'lit';
import type { WaSelectEvent } from '@awesome.me/webawesome/dist/events/events.js';

// Local imports - launcher
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { Surface } from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { makerIcon } from '@ui/copy/makerIcons';
import { WORKING_DIRECTORY_LABEL } from '@ui/copy/requestCards';
import { actionMenu } from '@ui/wa/actionMenu';
import type { IconName } from '@ui/wa/iconNames';

export interface ChipMenu {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  readonly title: string;
  readonly items: TemplateResult;
  readonly onSelect: (event: WaSelectEvent) => void;
}

type Launch = Surface['launch'];

/** The agent and working directory menus beside the new task's model picker. */
export function launcherChipMenus(
  launch: Launch,
  host: HostSnapshot,
  actions: {
    setLaunch(patch: Partial<Launch>): void;
    openPlugins(): void;
  },
): ChipMenu[] {
  const menus: ChipMenu[] = [];
  // If a draft's agent disappears, the user can re-enable it or choose TeXRA.
  if (host.agents.length > 0 || launch.agent !== '') {
    const options = [
      { name: '', label: 'TeXRA', icon: 'robot' as const },
      ...host.agents.map(({ name, label, plugin }) => ({
        name,
        label,
        icon: makerIcon(plugin) ?? 'robot',
      })),
    ];
    const chosen = options.find((option) => option.name === launch.agent);
    menus.push({
      id: 'composer-agent',
      icon: chosen?.icon ?? 'robot',
      label: chosen?.label ?? `${launch.agent} (unavailable)`,
      title: 'Agent that runs the task',
      ...actionMenu([
        ...options.map((option) => ({
          icon: option.icon,
          label: option.label,
          checked: option.name === launch.agent,
          activate: () => actions.setLaunch({ agent: option.name }),
        })),
        {
          dividerBefore: true,
          icon: ACTION_ICON.settings,
          label: 'Manage agent plugins',
          focusesOwn: true,
          activate: actions.openPlugins,
        },
      ]),
    });
  }
  const [firstRoot] = host.workspaceRoots;
  if (firstRoot && host.workspaceRoots.length >= 2) {
    const root =
      host.workspaceRoots.find(
        (option) => option.value === launch.workingDirectory,
      ) ?? firstRoot;
    menus.push({
      id: 'composer-root',
      icon: 'folder',
      label: root.label,
      title: WORKING_DIRECTORY_LABEL,
      ...actionMenu(
        host.workspaceRoots.map((option) => ({
          label: option.label,
          checked: option.value === launch.workingDirectory,
          activate: () => actions.setLaunch({ workingDirectory: option.value }),
        })),
      ),
    });
  }
  return menus;
}
