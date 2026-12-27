// Third-party imports
import { noChange } from 'lit';
import { Directive, PartType, directive } from 'lit/directive.js';
import type { ElementPart, PartInfo } from 'lit/directive.js';

// Local imports
import { isOwnDetailsToggle } from '@ui/litControllers/detailsToggle';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import type { RunId } from '@texra-ai/worldline/schemas';

/**
 * Wire a surface-backed `<wa-details>` so opening or closing it dispatches a
 * `group` surface action for `key`. The surface owns the answer: the
 * disclosure's body follows the `expanded` map the host hands back, so the
 * caller keeps `?open` beside this directive and needs no per-row closure.
 *
 *   <wa-details ?open=${open} ${surfaceDisclosure(host, runId, key)}>
 *
 * `wa-show`/`wa-hide` BUBBLE (unlike the native `<details>` `toggle`), so one
 * listener serves both and `isOwnDetailsToggle` keeps a nested disclosure's
 * toggle from re-triggering every ancestor. Direction comes from the event
 * type, not local state.
 */
class SurfaceDisclosureToggle extends Directive {
  private host?: EventTarget;
  private runId?: RunId;
  private key = '';
  private listening = false;

  private readonly onToggle = (event: Event): void => {
    if (this.host === undefined || this.runId === undefined) return;
    if (!isOwnDetailsToggle(event)) return;
    this.host.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'group',
        runId: this.runId,
        key: this.key,
        expanded: event.type === 'wa-show',
      }),
    );
  };

  constructor(part: PartInfo) {
    super(part);
    if (part.type !== PartType.ELEMENT) {
      throw new Error('surfaceDisclosure binds an element, not an attribute.');
    }
  }

  render(_host: EventTarget, _runId: RunId, _key: string): typeof noChange {
    return noChange;
  }

  override update(
    part: ElementPart,
    [host, runId, key]: [EventTarget, RunId, string],
  ): typeof noChange {
    this.host = host;
    this.runId = runId;
    this.key = key;
    if (!this.listening) {
      this.listening = true;
      part.element.addEventListener('wa-show', this.onToggle);
      part.element.addEventListener('wa-hide', this.onToggle);
    }
    return noChange;
  }
}

export const surfaceDisclosure = directive(SurfaceDisclosureToggle);
