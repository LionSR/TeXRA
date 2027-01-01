/** A window's view of a project, over a service whose feed comes and goes. */
import { it } from '@effect/vitest';
import { Effect, Option, Schema, Stream } from 'effect';
import { expect } from 'vitest';

import type { WorkspaceRoots } from '@texra-ai/worldline';
import { AgentConfigSchema, generateRunId } from '@texra-ai/worldline/schemas';
import type { ServiceClient } from '@texra/controllers/server/client';
import { TaskFailed } from '@texra/controllers/server/protocol';
import { serviceSession } from '@texra/controllers/server/serviceSession';

const HELD = 'Another process already has this project open.';

// The window once gave up on the project for the connection's life, and
// reported each task it started, and paid for, as failed.
it.live('sees a project another process held when it connected', () =>
  Effect.gen(function* () {
    let held = true;
    const historyId = 'history';
    const feed = [
      {
        _tag: 'local',
        historyId,
        revision: 'revision',
        runsHere: [],
        requests: [],
      },
      { _tag: 'subscriptions', set: [] },
      { _tag: 'replay.complete' },
      { _tag: 'drained', cursor: 2 },
    ] as const;
    const started = { historyId, runId: generateRunId(), activation: 2 };
    // cast: the two procedures a start reaches stand for the client.
    const client = {
      'task.watch': () =>
        held
          ? Stream.fail(new TaskFailed({ message: HELD }))
          : Stream.concat(Stream.fromIterable(feed), Stream.never),
      'task.start': () => Effect.succeed(started),
    } as unknown as ServiceClient;
    const linked = { client, lost: Effect.never };
    const session = yield* serviceSession(
      {
        get: Effect.succeed(linked),
        changes: Stream.concat(Stream.succeed(linked), Stream.never),
      },
      '/project',
      // cast: a start over the service reads no root of the window's.
      {} as WorkspaceRoots,
    );
    const status = Effect.map(
      Stream.runHead(session.watched),
      Option.getOrNull,
    );
    expect(yield* status).toMatchObject({ away: HELD });

    held = false;
    const run = yield* session.start({
      config: Schema.decodeUnknownSync(AgentConfigSchema)({
        label: 'chat',
        model: 'test-model',
      }),
    });
    expect(run.runId).toBe(started.runId);
    expect(yield* status).toMatchObject({ historyId });
  }).pipe(Effect.scoped),
);
