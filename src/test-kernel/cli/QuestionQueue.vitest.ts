/**
 * The TUI's question queue over the view: which question the modal shows,
 * in what order, and how the status bar's attention list reads.
 */
import { layer } from '@effect/vitest';
import { Layer, Schema } from 'effect';
import { afterEach, beforeEach, expect } from 'vitest';

import { RunIdSchema, type RunId } from '@texra-ai/worldline/schemas';
import {
  attentionRequests,
  currentQuestion,
  foregroundQuestion,
} from '@cli/chat/tui/state/questionQueue';
import {
  startChat,
  rootRunId,
  sessionShortcut,
} from '@cli/chat/tui/state/cliState';
import { SessionGraph } from '@test/support/testKernel';
import {
  boundTestSessionView,
  seedView,
  viewWith,
} from './fixtures/sessionViewFixture';

const ROOT = Schema.decodeUnknownSync(RunIdSchema)('c0000a');
const RUN_A = Schema.decodeUnknownSync(RunIdSchema)('a0000a');
const RUN_B = Schema.decodeUnknownSync(RunIdSchema)('b0000b');

/** A pending question of `runId`, as the view lists it. */
function question(runId: RunId) {
  return {
    runId,
    requestId: `question-${runId}`,
    questions: [
      {
        question: 'Which bound?',
        options: [{ label: 'Upper' }, { label: 'Lower' }],
        multiSelect: false,
        allowFreeText: false,
      },
    ],
  };
}

// The view is bound on a runtime over the session graph, as the chat entry
// binds it; the surface itself is read synchronously.
layer(Layer.provideMerge(boundTestSessionView, SessionGraph.hosted), {
  excludeTestServices: true,
})('CLI question queue', (it) => {
  beforeEach(() => rootRunId.set(ROOT));
  afterEach(() => startChat());

  it('isolates questions, counts, and run lists to the current chat', () => {
    const view = viewWith(
      [
        { id: ROOT },
        { id: RUN_A, parentId: ROOT },
        // Another chat's run, which nothing in this terminal holds.
        { id: RUN_B, held: false },
      ],
      { requests: [question(RUN_B), question(RUN_A)] },
    );
    seedView(view);
    expect(currentQuestion.get()?.runId).toBe(RUN_A);
    expect(attentionRequests.get().map((request) => request.runId)).toEqual([
      RUN_A,
    ]);
    // The child's request holds its parent open.
    expect([1, 2, 3].map(sessionShortcut)).toEqual([ROOT, RUN_A, undefined]);

    // A background child still owned by this terminal keeps its question
    // card even after the root conversation has been cleared.
    rootRunId.set(undefined);
    const detachedView = viewWith([{ id: RUN_A }, { id: RUN_B, held: false }], {
      requests: view.listing.requests,
    });
    seedView(detachedView);
    expect(currentQuestion.get()?.runId).toBe(RUN_A);
    expect(attentionRequests.get().map((request) => request.runId)).toEqual([
      RUN_A,
    ]);
    expect([1, 2].map(sessionShortcut)).toEqual([RUN_A, undefined]);
  });

  // Failure mode: an unanswered request of a task left running hid the card
  // of the task on screen, and the keys that should answer it were typed
  // into the composer.
  it("shows this run's card while another held run also waits", () => {
    seedView(
      viewWith([{ id: ROOT }, { id: RUN_B }], {
        requests: [question(RUN_B), question(ROOT)],
      }),
    );
    expect(foregroundQuestion.get()?.runId).toBe(ROOT);
  });
});
