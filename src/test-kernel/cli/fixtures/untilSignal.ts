// Third-party imports
import { computed } from '@lit-labs/signals';
import { Effect } from 'effect';

// Local imports
import { subscribeToSignalChanges } from '@texra/shared/signals';

/** Done once `holds` reads true of the chat's signals (its state and the
 *  view it shows). */
export const untilSignal = (holds: () => boolean): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const watched = computed(holds);
    if (watched.get()) return resume(Effect.void);
    const unsubscribe = subscribeToSignalChanges([watched], () => {
      if (!watched.get()) return;
      unsubscribe();
      resume(Effect.void);
    });
    return Effect.sync(unsubscribe);
  });
