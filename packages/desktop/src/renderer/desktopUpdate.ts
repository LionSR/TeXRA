import type { DesktopUpdate } from '../shared/desktopShellMessages';

/** Keep the sidebar, the tooltip and the Settings action in sync. */
export function desktopUpdateText({
  state,
  version,
  percent,
}: NonNullable<DesktopUpdate>) {
  const name = `TeXRA ${version}`;
  switch (state) {
    case 'manual':
      return {
        label: 'Update available',
        action: 'Open downloads…',
        help: `${name} needs a manual install.`,
      };
    case 'available':
      return {
        label: 'Update available',
        action: 'Download update…',
        help: `${name} is available.`,
      };
    case 'downloading': {
      const label =
        percent === 100
          ? 'Preparing…'
          : percent
            ? `Downloading ${percent}%`
            : 'Downloading…';
      return {
        label,
        action: label,
        help: `Preparing ${name} to install when you quit.`,
      };
    }
    case 'ready':
      return {
        label: 'Update ready',
        action: 'Restart and install…',
        help: `${name} will install when you quit.`,
      };
    case 'failed':
      return {
        label: 'Update failed',
        action: 'Try again…',
        help: `${name} could not be prepared.`,
      };
  }
}
