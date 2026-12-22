/**
 * Per-workspace roots: the four host services whose value depends on which
 * project (workspace folder) a piece of code is working on. They are the
 * owning session's (`SessionRoots`) rather than a process-wide object,
 * so one process can hold many sessions, each rooted in its own folder.
 *
 * Resolution is by hand, not by ambient scope: a caller answers for the
 * workspace whose roots it was given — a tool call's `call.roots`, a run's
 * or a request's `SessionRoots`, a host command's `session.roots`. There is no ambient
 * holder: `SessionHandleInit.roots` is required, so every session is opened over roots its composition root named, and this
 * module declares the record without holding one.
 */
import { Context } from 'effect';

import type { ConfigProvider, StateStore } from '@shared/config/settings';

/** One workspace's host services: its folder, storage, configuration and
 *  state stores, as the session opened over it holds them. */
export interface WorkspaceRoots {
  /** Canonical physical workspace root, or undefined when no folder is open. */
  readonly workspace: string | undefined;
  /**
   * The storage root this process opened (a host's per-user directory, an
   * SDK embedder's `storageDir`): every storage path below derives from it, and
   * the files a person keeps there (the MCP config, their skills and the
   * `AGENTS.md` a workspace without one falls back to) are found in it.
   */
  readonly storageRoot: string;
  /** Application-owned storage for this project's state: session services
   * use this exact root. */
  readonly storage: string;
  /**
   * Cross-workspace global storage root. Process-wide by construction — every
   * host derives it from the one storage root it opened — and carried here
   * rather than as a process-wide value so the storage paths have a single
   * carrier.
   */
  readonly globalStorage: string;
  /** Workspace-scoped configuration (project `.texra/config.json` plus global). */
  readonly config: ConfigProvider;
  /** Workspace-scoped key-value state. */
  readonly workspaceState: StateStore;
  /**
   * Settings shared by every checkout of this workspace's git repository
   * (the catalog's `repoState` slot), in the global database.
   */
  readonly repoState: StateStore;
  /**
   * Process-wide application state: one of the slots the settings catalog
   * resolves a row against (`config`, `workspaceState`, `repoState`,
   * `globalState`).
   * Process-wide by construction like {@link globalStorage}, and carried here
   * rather than as a process-wide value so a caller that has resolved its roots holds
   * every slot. Inside Effect the owner is the `AppState` service.
   */
  readonly globalState: StateStore;
}

/** The roots of the session the caller runs in: provided once by the session
 *  layer, read by its runs, requests and host commands. */
export class SessionRoots extends Context.Service<
  SessionRoots,
  WorkspaceRoots
>()('@texra-ai/worldline/session/SessionRoots') {}
