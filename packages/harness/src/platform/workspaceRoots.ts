/**
 * Per-workspace roots: the host services whose value depends on which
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
import { Context, type FileSystem, type Layer } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import type { ConfigProvider } from '@shared/config/settings';

/**
 * A machine a project is on when that is not this one: a container, a virtual
 * machine, a file system in a database. Each project can have its own.
 *
 * The project's files, commands, hooks, instructions, `.env` and skills are
 * there, and the plugins' probes look for their programs there. What the host
 * keeps stays here, whatever folder holds it: run history, the agents' notes,
 * saved outputs and its skills. The file tools reach those; a command there
 * does not. MCP servers and agents outside the harness run here too.
 */
export interface ProjectMachine {
  /** Names the machine, the same at every open: with the folder, it says
   *  which project this is, and so which history is its own. */
  readonly id: string;
  /**
   * How its files are read and its commands started, built with the project's
   * session and released when that closes: an open of a session already there
   * keeps what that one has. It cannot fail to build: a machine out of reach
   * fails the call that needs it. A command names the working directory and
   * variables it would have here, and the shell of a POSIX machine
   * (`/bin/sh`).
   */
  readonly services: Layer.Layer<FileSystem.FileSystem | ChildProcessSpawner>;
}

/** One workspace's host services: its folder, storage and configuration, as
 *  the session opened over it holds them. */
export interface WorkspaceRoots {
  /** Canonical physical workspace root, or undefined when no folder is open. */
  readonly workspace: string | undefined;
  /** The machine `workspace` is on; absent, this one. */
  readonly machine?: ProjectMachine;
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
  /** The settings as this workspace reads them: its project file, this
   *  user's private file for it, and the user's global file. */
  readonly config: ConfigProvider;
}

/** What a project is called beside others that are open: its folder, after
 *  its machine's id when it is on another (`machine:/folder`). Undefined
 *  with no folder open. */
export const projectName = ({
  workspace,
  machine,
}: Pick<WorkspaceRoots, 'workspace' | 'machine'>): string | undefined =>
  workspace !== undefined && machine ? `${machine.id}:${workspace}` : workspace;

/** The roots of the session the caller runs in: provided once by the session
 *  layer, read by its runs, requests and host commands. */
export class SessionRoots extends Context.Service<
  SessionRoots,
  WorkspaceRoots
>()('@texra-ai/worldline/session/SessionRoots') {}
