// Terminal feature discovery. It writes a batch of capability queries, then
// `CSI c` (Device Attributes 1), which every terminal answers: a feature whose
// reply lands before that answer is supported.

import { signal } from '@lit-labs/signals';
import { Effect } from 'effect';

interface TerminalCapabilities {
  /** Kitty keyboard progressive enhancement protocol (`CSI ? u`). */
  readonly kittyKeyboard: boolean;
  /** OSC 4 (color table) is honored — proxy for OSC-family support. */
  readonly oscColorReports: boolean;
}

const NONE: TerminalCapabilities = {
  kittyKeyboard: false,
  oscColorReports: false,
};

export const terminalCapabilities = signal<TerminalCapabilities>(NONE);

/** Kitty keyboard, OSC 4 color, then DA1. */
const QUERIES = '\x1b[?u\x1b]4;0;?\x07\x1b[c';

/* eslint-disable no-control-regex */
const KITTY_KEYBOARD_REPLY = /\x1b\[\?[\d;]*u/; // `CSI ? <flags> u`
const OSC_COLOR_REPLY = /\x1b\]4;0;rgb:/; // `OSC 4 ; <index> ; rgb:...`
const DA1_REPLY = /\x1b\[\?[\d;]*c/; // `CSI ? <attrs> c`
/* eslint-enable no-control-regex */

/**
 * Discover the terminal's capabilities once at startup and publish them. A
 * terminal that never answers DA1 costs 250 ms and has none. Raw mode is
 * restored however discovery ends.
 */
export const discoverTerminalCapabilities = Effect.fnUntraced(function* (
  stdin: NodeJS.ReadStream,
  stdout: NodeJS.WriteStream,
) {
  if (!stdin.isTTY || !stdout.isTTY) return NONE;
  // What has arrived so far; the timeout answers with it.
  let reply = '';
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      const wasRaw = stdin.isRaw;
      stdin.setRawMode(true);
      stdin.resume();
      return wasRaw;
    }),
    () =>
      Effect.callback<void>((resume) => {
        const onData = (chunk: Buffer): void => {
          reply += chunk.toString('utf8');
          if (!DA1_REPLY.test(reply)) return;
          stdin.off('data', onData);
          resume(Effect.void);
        };
        stdin.on('data', onData);
        stdout.write(QUERIES);
        // Runs when the timeout interrupts the wait.
        return Effect.sync(() => stdin.off('data', onData));
      }).pipe(Effect.timeoutOption(250)),
    (wasRaw) =>
      Effect.sync(() => {
        if (!wasRaw) stdin.setRawMode(false);
      }),
  ).pipe(
    Effect.map((): TerminalCapabilities => {
      const caps = {
        kittyKeyboard: KITTY_KEYBOARD_REPLY.test(reply),
        oscColorReports: OSC_COLOR_REPLY.test(reply),
      };
      terminalCapabilities.set(caps);
      return caps;
    }),
  );
});
