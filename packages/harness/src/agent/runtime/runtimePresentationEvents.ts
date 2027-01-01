import { type Effect, Schema } from 'effect';

import type {
  RequestShowErrorPayload,
  RequestShowInstructionPayload,
} from '@shared/schemas';

/**
 * The notices the runtime and an embedder's tools show a person through the
 * session's host, each named for what it says, never for a screen of one
 * application. They are not stored.
 */
export interface RuntimePresentationEventPayloads {
  requestShowInstruction: RequestShowInstructionPayload;
  requestShowError: RequestShowErrorPayload;
}

/** The name of a notice the runtime asks a host to show. */
export type RuntimePresentationEvent = keyof RuntimePresentationEventPayloads;

/** Every event name, as {@link HostPresentationFailed} records it. */
const RuntimePresentationEventSchema = Schema.Literals([
  'requestShowInstruction',
  'requestShowError',
] as const satisfies readonly RuntimePresentationEvent[]);

/** How a notice is shown beyond its payload (`Notices.emit`). */
export interface AgentRuntimeEmitOptions {
  /**
   * Shown through `requestShowError` on the same host when presenting this
   * event throws: for a notice that is a failure's only surface.
   */
  readonly fallbackMessage?: string;
}

/**
 * What a host answers an `emit` with: the program that presents the notice,
 * which the runtime forks and reports the failure of, or nothing when the host
 * already presented it.
 */
export type HostPresentation = Effect.Effect<void, Error> | void;

/**
 * One handler per {@link RuntimePresentationEventPayloads} key. A host builds
 * this as an object literal and dispatches with `handlers[event](payload)`: no
 * per-event payload cast is needed, and omitting a key is a compile error.
 */
export type PresentationEventHandlers<Result = unknown> = {
  [K in keyof RuntimePresentationEventPayloads]: (
    payload: RuntimePresentationEventPayloads[K],
  ) => Result;
};

/**
 * A host's `emit` threw. A failure of the program it answers with is not this
 * one: `presentOn` logs it on the fiber that runs it.
 */
export class HostPresentationFailed extends Schema.TaggedError<HostPresentationFailed>()(
  'HostPresentationFailed',
  {
    event: RuntimePresentationEventSchema,
    cause: Schema.Defect(),
  },
) {}
