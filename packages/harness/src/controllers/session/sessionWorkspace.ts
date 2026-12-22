/**
 * What a session graph of the store is opened on: the storage root its
 * project store and run folders are under. Effect code reads it from
 * context, never from ambient state: Effect's scheduler drains many fibers'
 * continuations in one turn, so ambient state bleeds across fibers.
 */
import { Context } from 'effect';

export class SessionWorkspace extends Context.Service<
  SessionWorkspace,
  {
    /** The storage root of `@platform/workspaceRoots`. */
    readonly storage: string;
  }
>()('@texra-ai/worldline/session/SessionWorkspace') {}
