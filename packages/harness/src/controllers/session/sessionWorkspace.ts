/**
 * What a session graph of the store is opened on: the storage root its
 * project store and run folders are under, provided per session by
 * `sessionLayer.ts` from the session's roots, and as `{ storage }` alone by
 * the graphs that hold no roots (the read-only session reader and the
 * project database). Effect code reads it from context, never from ambient
 * state: Effect's scheduler drains many fibers' continuations in one turn,
 * so ambient state bleeds across fibers.
 */
import { Context } from 'effect';

import type { ConfigProvider } from '@shared/config/settings';

export class SessionWorkspace extends Context.Service<
  SessionWorkspace,
  {
    /** The storage root of `@platform/workspaceRoots`. */
    readonly storage: string;
    /** The session's config provider, for the debug setting a display read
     *  samples; a graph with no roots has none and reads it as off. */
    readonly config?: ConfigProvider;
  }
>()('@texra-ai/worldline/session/SessionWorkspace') {}
