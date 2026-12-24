import type { RunTone } from '@ui/copy/runStatus';

/** Web Awesome's semantic `variant` on a callout, tag or badge. */
type WaVariant = 'brand' | 'neutral' | 'success' | 'warning' | 'danger';

/** The variant a status tone gives a notice, badge or tag: the colour `toneStyles`
 *  gives the same tone's `tone-*` class, where a running status paints in
 *  the accent. */
export function toneVariant(tone: RunTone): WaVariant {
  return tone === 'running' ? 'brand' : tone;
}
