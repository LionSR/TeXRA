/** The other projects open in this process, as a session's tools reach
 *  them: enough to list a project's runs and queue a message on one. */

// Third-party imports
import { Context, Effect } from 'effect';

// Local imports
import type { Inbox } from '@agent/followUp/Inbox';
import { SessionRoots } from '@platform/rootedFs';
import { ToolError } from '@shared/schemas';
import type { SessionViewAccess } from '@shared/session/runHistory';

type PeerSession = Context.Context<SessionRoots | SessionViewAccess | Inbox>;

/** The sessions open here besides this one, read at each use: a project
 *  can open or close while a run works. */
export class PeerSessions extends Context.Service<
  PeerSessions,
  Effect.Effect<readonly PeerSession[]>
>()('@texra-ai/worldline/agent/PeerSessions') {}

/** Each other open project with a folder, by its absolute path. */
export const openProjects = Effect.gen(function* () {
  const peers = yield* yield* PeerSessions;
  return new Map(
    peers.flatMap((peer) => {
      const { workspace } = Context.get(peer, SessionRoots);
      return workspace === undefined ? [] : [[workspace, peer] as const];
    }),
  );
});

/** The session of the open project at `project`. */
export const openProject = Effect.fn('openProject')(function* (
  project: string,
) {
  const projects = yield* openProjects;
  const peer = projects.get(project);
  if (peer) return peer;
  const open = [...projects.keys()].join(', ') || 'none';
  return yield* new ToolError(
    `No other open project at ${project}. Open projects: ${open}.`,
  );
});
