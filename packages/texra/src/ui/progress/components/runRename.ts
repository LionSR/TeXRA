// Third-party imports
import { html, type TemplateResult } from 'lit';
import { ref } from 'lit/directives/ref.js';

// Local imports
import type { RunView } from '@texra-ai/worldline/schemas';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { isCommitEnter } from '@ui/wa/keyActivation';

/** Fields whose edit has finished: Enter closes the field, and removing it
 *  then blurs it, which must not finish the edit a second time. */
const finished = new WeakSet<EventTarget>();

// Lit sets the ref while the new template is still detached, so focusing
// waits until the field is in the document.
function focusAndSelect(element: Element | undefined): void {
  if (!(element instanceof HTMLInputElement)) return;
  queueMicrotask(() => {
    element.focus();
    element.select();
  });
}

/**
 * The in-place rename field for a run, wherever its title is shown (the run
 * header, a run tab). It selects its text on focus; Enter or leaving it
 * dispatches `run.rename` on `host` with a changed title, Esc cancels, and
 * `onClose` closes the field either way. Keys stay inside it, so row and view
 * shortcuts do not fire while typing.
 */
export function renameRunField(
  host: EventTarget,
  options: {
    readonly runId: RunView['id'];
    readonly title: string;
    /** Placement class beside the shared `.inline-rename` skin. */
    readonly className: string;
    readonly onClose: () => void;
  },
): TemplateResult {
  const finish = (event: Event, save: boolean): void => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement) || finished.has(input)) return;
    finished.add(input);
    const title = input.value.trim();
    if (save && title && title !== options.title)
      host.dispatchEvent(
        SessionUiEvents.runtime({
          kind: 'run.rename',
          runId: options.runId,
          title,
        }),
      );
    options.onClose();
  };
  return html`<input
    class="inline-rename ${options.className}"
    aria-label="Task title"
    .value=${options.title}
    ${ref(focusAndSelect)}
    @keydown=${(event: KeyboardEvent) => {
      event.stopPropagation();
      if (isCommitEnter(event)) finish(event, true);
      else if (event.key === 'Escape') finish(event, false);
    }}
    @blur=${(event: FocusEvent) => finish(event, true)}
  />`;
}
