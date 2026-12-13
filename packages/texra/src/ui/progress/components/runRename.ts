// Third-party imports
import type { TemplateResult } from 'lit';

// Local imports - component
import type { RunView } from '@texra-ai/worldline/schemas';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { inlineRenameField } from '@ui/wa/inlineRename';

/**
 * The in-place rename field for a run, wherever its title is shown (the run
 * header, a run tab). Each site sets its own placement class and what closing
 * the field does; the accessible label and the `run.rename` a save dispatches
 * on `host` are the same at every site.
 */
export function renameRunField(
  host: EventTarget,
  options: {
    readonly runId: RunView['id'];
    readonly title: string;
    readonly className: string;
    readonly onClose: () => void;
  },
): TemplateResult {
  return inlineRenameField({
    value: options.title,
    label: 'Task title',
    className: options.className,
    onRename: (title) =>
      host.dispatchEvent(
        SessionUiEvents.runtime({
          kind: 'run.rename',
          runId: options.runId,
          title,
        }),
      ),
    onClose: options.onClose,
  });
}
