/**
 * The chat-session controller over a real persistent session: what the chat
 * exits as, and which run it names as its root, when no run is started.
 *
 * Failure modes:
 * - a resume of a run that does not exist exits as a success;
 * - a root the view no longer holds exits as a success;
 * - a background task resumed beside an empty chat becomes its conversation;
 * - an older root's failed result takes the chat's root from a newer launch.
 */
import { layer } from '@effect/vitest';
import { Effect, Exit, Schema, Scope, SubscriptionRef } from 'effect';
import { assert, describe, expect } from 'vitest';

import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { scopeRunner } from '@cli/chat/scopeRunner';
import { createChatSessionController } from '@cli/chat/chatSessionController';
import { EMPTY_DRAFT } from '@cli/chat/tui/input/draftAttachments';
import {
  patchSessionMeta,
  rootRunId,
  startChat,
} from '@cli/chat/tui/state/cliState';
import { bindSessionView } from '@cli/chat/tui/state/sessionView';
import { TuiSession } from '@cli/chat/tui/state/sessionRunState';
import { runStart } from '@test/support/sessionRows';
import { holdTestRun, publishTestRows } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  SessionGraph,
  TestSession,
  sessionHandleOf,
} from '@test/support/testKernel';
import { TEXRA_APP, texraHosted } from '@test/support/texraApp';
import { entryAgent } from '@texra/agent/entryAgent';

/**
 * The chat over a persistent session of the test's host, as the chat entry
 * builds it: the session's view bound into the TUI's signal, a fresh
 * conversation on the entry agent, and the controller over its own chat
 * and shutdown scopes, closed with the test.
 */
const openChat = () =>
  Effect.gen(function* () {
    const { roots } = yield* FakeHost;
    const session = yield* TestSession.open(roots, {
      persistent: true,
      answeredFromView: true,
    });
    const runtime = yield* SessionGraph.runtime;
    const unbind = bindSessionView(runtime, {
      current: session.view.current,
      changes: session.view.changes,
    });
    yield* Effect.addFinalizer(() => Effect.sync(unbind));
    // A fresh conversation, which the test leaves behind fresh again: the
    // chat's state is the worker's, shared with the next suite.
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        startChat();
        patchSessionMeta({ chat: entryAgent(), model: 'openai/gpt-6.1-sol' });
      }),
      () => Effect.sync(() => startChat()),
    );
    const scope = () =>
      Effect.acquireRelease(Scope.make(), (made) =>
        Scope.close(made, Exit.void),
      );
    const tui = new TuiSession();
    const ctrl = createChatSessionController({
      session: tui,
      runSession: session,
      attach: session.attach,
      invocation: {
        commandName: 'chat',
        cwd: roots.workspace ?? roots.storage,
        skillSourcePaths: [],
      },
      chat: scopeRunner(runtime, yield* scope()),
      untilShutdown: scopeRunner(runtime, yield* scope()),
      cwd: roots.workspace ?? roots.storage,
      stores: roots,
      runtime,
      approvalPolicy: () => undefined,
      draft: yield* SubscriptionRef.make(EMPTY_DRAFT),
      modelConnection: { connected: Effect.void, open: Effect.succeed(false) },
    });
    return { tui, ctrl, session };
  });

const decodeRunId = Schema.decodeUnknownSync(RunIdSchema);

describe('createChatSessionController', () => {
  layer(texraHosted, { excludeTestServices: true })((it) => {
    it.layer(FakeHost.layer({ app: TEXRA_APP }), {
      buildPerTest: true,
    })((it) => {
      it.effect(
        'keeps a program running beside the chat out of the conversation',
        () =>
          Effect.gen(function* () {
            const { session } = yield* openChat();
            const handle = yield* sessionHandleOf(session);
            const id = decodeRunId('d11111');
            yield* publishTestRows(handle, [
              runStart(id, { identity: { kind: 'script', title: 'Checks' } }),
            ]);
            yield* holdTestRun(handle, id);
            expect(rootRunId.get()).toBeUndefined();
          }),
      );

      it.effect(
        'exits as a usage error when the task to resume is not found',
        () =>
          Effect.gen(function* () {
            const { tui, ctrl } = yield* openChat();
            yield* ctrl.resume(decodeRunId('aaaaaa'));

            expect(tui.exitCode).toBe(CliExitCode.Usage);
          }),
      );

      it.effect(
        'exits as a failure when the root is missing from the view',
        () =>
          Effect.gen(function* () {
            // The root's result arrives only once the view shows its end,
            // so a root the view no longer holds lost its end.
            const { tui } = yield* openChat();
            rootRunId.set(decodeRunId('a11111'));

            expect(tui.exitCode).toBe(CliExitCode.AgentError);
          }),
      );

      it.effect(
        "keeps a newer launch when the older root's result fails meanwhile",
        () =>
          Effect.gen(function* () {
            // Root A's result fails while the chat's next launch, B, is
            // still on its way: B is newer, so it still names its run when
            // it ends.
            const { tui } = yield* openChat();
            rootRunId.set(decodeRunId('a11111'));
            const launched = tui.claimLaunch();
            assert(launched !== undefined, 'no root is in flight');
            tui.rootFailed(decodeRunId('a11111'));
            tui.endLaunch(launched, { runId: decodeRunId('b22222') });

            expect(rootRunId.get()).toBe('b22222');
          }),
      );
    });
  });
});
