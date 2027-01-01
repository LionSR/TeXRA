// The renderer's window messages, both ways.

import { Predicate, Result, Schema } from 'effect';
import { hostBridge } from '@texra/shared/hostBridge';
import type { DesktopRequestSchema } from '../shared/desktopInboundMessages';
import { DesktopOutboundMessageSchema } from '../shared/desktopOutboundMessages';

/** Ask the main process for something, typed by what it decodes. */
export function postToMain(message: typeof DesktopRequestSchema.Encoded): void {
  hostBridge.postMessage(message);
}

type Push = typeof DesktopOutboundMessageSchema.Type;

type PushByCommand = { [P in Push as P['command']]: P };

/** The one listener of the push channel: each push, decoded, to its route. */
export function createMessageRoutes(routes: {
  [C in keyof PushByCommand]: (message: PushByCommand[C]) => void;
}): (data: unknown) => void {
  // Generic over the command so the route and its message stay correlated.
  const run = <C extends keyof PushByCommand>(
    command: C,
    message: PushByCommand[C],
  ): void => routes[command](message);
  const decode = Schema.decodeUnknownResult(DesktopOutboundMessageSchema);
  return (data) => {
    if (
      !Predicate.hasProperty(data, 'command') ||
      !Predicate.isString(data.command)
    ) {
      console.warn('Dropped a desktop push without a command.');
      return;
    }
    const parsed = decode(data);
    if (!Result.isSuccess(parsed)) {
      console.warn(`Dropped a malformed ${data.command} push`, parsed.failure);
      return;
    }
    run(parsed.success.command, parsed.success);
  };
}
