import WaSelect from '@awesome.me/webawesome/dist/components/select/select.js';

/** The value a `wa-select` change event leaves, '' by default. Read from the
 *  host the handler is on: the event's target can be an inner element. */
export function readSelectValue(event: Event): string {
  const select = event.currentTarget;
  return select instanceof WaSelect && typeof select.value === 'string'
    ? select.value
    : '';
}
