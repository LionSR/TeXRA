/** Ordered session view inputs shared by the runtime, transport framer, and
 *  webview. */
import { Context, type Stream } from 'effect';
import type { SessionSubscription, SessionViewInput } from '@shared/schemas';

/** The session view's inputs, in reader order, for the runs a reader
 *  subscribes to. */
export class SessionInputs extends Context.Service<
  SessionInputs,
  {
    /** A complete replay batch followed by ordered event, text, and local
     *  batches. A reader never observes a partially collected replay. */
    readonly read: (
      subscription: SessionSubscription,
    ) => Stream.Stream<readonly SessionViewInput[]>;
  }
>()('@texra-ai/worldline/session/SessionInputs') {}
