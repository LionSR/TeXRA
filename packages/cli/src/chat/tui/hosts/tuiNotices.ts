// Third-party imports
import { Effect } from 'effect';

// Local imports
import type { Notices } from '@texra/hosts/uiHosts';
import { appendLocalNotice } from '../state/transcript';

/** The TUI's notices: each a transcript notice, whose level reads from its
 *  words. */
export const tuiNotices: Notices = {
  notify: (_level, message) => Effect.sync(() => appendLocalNotice(message)),
};
