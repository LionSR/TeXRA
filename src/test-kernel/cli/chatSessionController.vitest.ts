import { layer } from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { assert, expect } from 'vitest';

import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { rootRunId, startChat } from '@cli/chat/tui/state/cliState';
import { TuiSession } from '@cli/chat/tui/state/sessionRunState';
import { SessionGraph } from '@test/support/testKernel';
import { boundTestSessionView } from './fixtures/sessionViewFixture';

const decodeRunId = Schema.decodeUnknownSync(RunIdSchema);

layer(Layer.provideMerge(boundTestSessionView, SessionGraph.hosted))((it) => {
  it.effect("keeps a newer launch when the older root's result fails", () =>
    Effect.gen(function* () {
      // The chat's state is the worker's, shared with the next suite.
      yield* Effect.acquireRelease(Effect.sync(startChat), () =>
        Effect.sync(startChat),
      );
      // Root A's result fails while the chat's next launch, B, is still on
      // its way: B is newer, so it still names its run when it ends.
      const tui = new TuiSession();
      rootRunId.set(decodeRunId('a11111'));
      const launched = tui.claimLaunch();
      assert(launched !== undefined, 'no root is in flight');
      tui.rootFailed(decodeRunId('a11111'));
      tui.endLaunch(launched, { runId: decodeRunId('b22222') });

      expect(rootRunId.get()).toBe('b22222');
    }),
  );
});
