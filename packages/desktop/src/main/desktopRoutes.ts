import { Effect, Predicate, Result, Schema } from 'effect';

import type { ProcessServices } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { DesktopRequestSchema } from '../shared/desktopInboundMessages.js';

type DesktopRequest = typeof DesktopRequestSchema.Type;
type RequestByCommand = {
  [R in DesktopRequest as R['command']]: R;
};
type DesktopRequestCommand = keyof RequestByCommand;

/** The program each renderer request runs, by its command: all of them, or
 *  the ones a surface owns. */
export type DesktopRoutes<
  Command extends DesktopRequestCommand = DesktopRequestCommand,
> = {
  readonly [C in Command]: (
    request: RequestByCommand[C],
  ) => Effect.Effect<void, Error, ProcessServices>;
};

const decode = Schema.decodeUnknownResult(DesktopRequestSchema);

/** The program `routes` runs for one message of the renderer. One that is no
 *  request is renderer drift: logged, and no program runs. */
export function routeRequest(
  routes: DesktopRoutes,
  message: unknown,
): Effect.Effect<void, Error, ProcessServices> {
  const parsed = decode(message);
  if (Result.isFailure(parsed)) {
    const name = Predicate.hasProperty(message, 'command')
      ? String(message.command)
      : 'unnamed';
    return Effect.logWarning(
      `Dropped a malformed ${name} request: ${parsed.failure.message}`,
    ).pipe(withLogChannel('desktop'));
  }
  // Generic over the command so the route and its request stay correlated.
  const run = <C extends DesktopRequestCommand>(
    command: C,
    request: RequestByCommand[C],
  ) => routes[command](request);
  return run(parsed.success.command, parsed.success);
}
