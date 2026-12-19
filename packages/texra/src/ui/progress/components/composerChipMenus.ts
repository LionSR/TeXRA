/**
 * The new-task composer's chip menus beside its model picker: the agent
 * that runs the task, when a plugin registers a coding agent, and the
 * working directory, when there are two or more roots. A chip is a menu over the
 * launcher's selections, each item setting its own; the composer renders it.
 */
import type { TemplateResult } from 'lit';
import type { WaSelectEvent } from '@awesome.me/webawesome/dist/events/events.js';

import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { Surface } from '@texra/shared/session/surface';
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

/** The launcher's chips beside its model: the working directory when there
 *  are two or more roots. */
export function launcherChipMenus(
  launch: Launch,
  host: HostSnapshot,
  actions: { setLaunch(patch: Partial<Launch>): void },
): ChipMenu[] {
  const menus: ChipMenu[] = [];
  // Keep the way back to TeXRA when the last agent is switched off mid-draft.
  if (host.agents.length > 0 || launch.agent !== '') {
    const options = [{ name: '', label: 'TeXRA' }, ...host.agents];
    menus.push({
      id: 'composer-agent',
      icon: 'robot',
      label:
        options.find((option) => option.name === launch.agent)?.label ??
        `${launch.agent} (unavailable)`,
      title: 'Agent that runs the task',
      ...actionMenu(
        options.map((option) => ({
          label: option.label,
          checked: option.name === launch.agent,
          activate: () => actions.setLaunch({ agent: option.name }),
        })),
      ),
    });
  }
  if (host.workspaceRoots.length >= 2) {
    const root = host.workspaceRoots.find(
      (option) => option.value === launch.workingDirectory,
    );
    menus.push({
      id: 'composer-root',
      icon: 'folder-open',
      label: root?.label ?? host.workspaceRoots[0].label,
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
