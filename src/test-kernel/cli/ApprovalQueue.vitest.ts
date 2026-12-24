/**
 * The TUI's approval Surface over the view: which request the modal shows,
 * in what order, and how the status bar's attention list reads.
 */
import { layer } from '@effect/vitest';
import { Layer, Schema } from 'effect';
import { afterEach, beforeEach, expect } from 'vitest';

import { RunIdSchema, type RunId } from '@texra-ai/worldline/schemas';
import {
  attentionRequests,
  currentApproval,
  foregroundApproval,
  stagePresentation,
  type TuiRequest,
} from '@cli/chat/tui/state/approvalQueue';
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

const BASH_PAYLOAD = {
  kind: 'bash',
  data: { command: 'echo ok' },
} satisfies TuiRequest;

/** A pending bash request of `runId`, as the view lists it. */
function bashRequest(runId: RunId, requestId = `bash-${runId}`) {
  return {
    runId,
    requestId,
    payload: BASH_PAYLOAD,
    answeredBy: 'bash' as const,
  };
}

// The view is bound on a runtime over the session graph, as the chat entry
// binds it; the surface itself is read synchronously.
layer(Layer.provideMerge(boundTestSessionView, SessionGraph.hosted), {
  excludeTestServices: true,
})('CLI approval surface', (it) => {
  beforeEach(() => rootRunId.set(ROOT));
  afterEach(() => startChat());

  it('isolates approval prompts, counts, and run lists to the current chat', () => {
    const view = viewWith(
      [
        { id: ROOT },
        { id: RUN_A, parentId: ROOT },
        // Another chat's run, which nothing in this terminal holds.
        { id: RUN_B, held: false },
      ],
      { requests: [bashRequest(RUN_B), bashRequest(RUN_A)] },
    );
    seedView(view);
    expect(currentApproval.get()?.runId).toBe(RUN_A);
    expect(attentionRequests.get().map((request) => request.runId)).toEqual([
      RUN_A,
    ]);
    // The child's request holds its parent open.
    expect([1, 2, 3].map(sessionShortcut)).toEqual([ROOT, RUN_A, undefined]);

    // A background child still owned by this terminal keeps its approval
    // path even after the root conversation has been cleared.
    rootRunId.set(undefined);
    const detachedView = viewWith([{ id: RUN_A }, { id: RUN_B, held: false }], {
      requests: view.listing.requests,
    });
    seedView(detachedView);
    expect(currentApproval.get()?.runId).toBe(RUN_A);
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
        requests: [bashRequest(RUN_B), bashRequest(ROOT)],
      }),
    );
    expect(foregroundApproval.get()?.runId).toBe(ROOT);
  });

  // Failure mode: `/clear` emptied the staged previews with the chat's
  // state, and the follower that staged them, which outlives the chat, never
  // stages a listed request again: the edit kept its count and lost its card.
  it("keeps a background child's tool edit card across a cleared chat", () => {
    const edit = {
      runId: RUN_A,
      requestId: 'edit-a',
      payload: {
        kind: 'toolEdit' as const,
        data: {
          path: '/project/a.tex',
          relativePath: 'a.tex',
          sourceTool: 'edit',
          lineChanges: { added: 1, removed: 0 },
        },
      },
      answeredBy: 'toolEdit' as const,
    };
    seedView(
      viewWith([{ id: ROOT }, { id: RUN_A, parentId: ROOT }], {
        requests: [edit],
      }),
    );
    stagePresentation(edit.requestId, {
      kind: 'unavailable',
      reason: 'not read',
    });
    expect(currentApproval.get()?.requestId).toBe(edit.requestId);

    startChat();
    seedView(viewWith([{ id: RUN_A }], { requests: [edit] }));
    expect(currentApproval.get()?.requestId).toBe(edit.requestId);
  });
});
