import { beforeEach, describe, expect, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';
import { RpcSerialization } from 'effect/rpc';
import { assert } from 'vitest';

import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { agentTrace, runEventDraft } from '@shared/session/agentTrace';
import { logUserMessage } from '@agent/trace/traceLogs';
import { prepareEventDraft } from '@controllers/session/rowCodec';
import type { StoredAgentEvent } from '@shared/session/agentEvent';
import { SessionViewInputSchema } from '@texra-ai/worldline/transcript';
import { runStart } from '@test/support/sessionRows';
import {
  buildRunTranscript,
  createTestRunTrace,
} from '@test/support/sessionTestUtils';
import type { AgentTrace } from '@texra-ai/worldline/plugins';

// #7508: the userMessage row's attachment-kind/count payload — logUserMessage
// stamps data.attachments when attachments are present and stays byte-for-byte
// the same (no `data` at all) for the common no-media case.
describe('logUserMessage', () => {
  let logger: AgentTrace;
  let runTrace: ReturnType<typeof createTestRunTrace>;

  beforeEach(() => {
    runTrace = createTestRunTrace(
      Schema.decodeUnknownSync(RunIdSchema)('a5e0e5'),
    );
    logger = runTrace.trace;
  });

  // A live RPC frame must not turn absent JSON data into null and replace
  // the user's message with a malformed-payload diagnostic.
  it.effect(
    'keeps a payload-free user message through the live JSON RPC codec',
    () =>
      Effect.gen(function* () {
        const events: StoredAgentEvent[] = [];
        const trace = agentTrace((event) =>
          Effect.sync(() => events.push(event)),
        );
        yield* logUserMessage(trace, 'Second message');
        const event = events[0];
        assert(event);
        const draft = runEventDraft(
          Schema.decodeUnknownSync(RunIdSchema)('a5e0e5'),
          event,
        );
        const prepared = prepareEventDraft(draft);
        const inputs = Schema.Array(SessionViewInputSchema);
        const frame = Schema.decodeUnknownSync(inputs)([
          {
            _tag: 'event',
            read: 'all',
            event: {
              ...runStart(draft.aggregateId, { takesFollowUps: true }),
              uid: crypto.randomUUID(),
              seq: 1,
              commit: 1,
              at: 0,
            },
          },
          {
            _tag: 'event',
            read: 'all',
            event: { ...prepared.draft, seq: 2, commit: 2, at: 1 },
          },
        ]);
        const codec = RpcSerialization.ndjson.codecFor(inputs);
        const parser = RpcSerialization.ndjson.makeUnsafe();
        const wire = parser.encode(Schema.encodeSync(codec)(frame));
        assert(wire !== undefined);
        const received = Schema.decodeUnknownSync(codec)(parser.decode(wire));
        const rows = buildRunTranscript(
          received.flatMap((input) =>
            input._tag === 'event' ? [input.event] : [],
          ),
        ).rows;
        expect(rows).toMatchObject([
          { kind: 'user', text: { full: 'Second message' } },
        ]);
      }),
  );

  // #13662, #13874: "Fork from here" refills the fork's composer from the
  // row, so the row keeps what the follow-up attached, by blob address: a
  // pasted file swept from storage leaves the fork its media.
  it.effect('records the attached media a fork puts back in its composer', () =>
    Effect.gen(function* () {
      const pasted = {
        name: 'pasted-image-1.png',
        reference: '[Image #2]',
        mimeType: 'image/png',
        digest: 'a'.repeat(64),
      };
      yield* logUserMessage(logger, 'Literal [Image #1], see [Image #2]', {
        attachments: ['image'],
        media: [pasted],
      });

      expect(runTrace.rows()[0]).toMatchObject({
        kind: 'user',
        attachments: ['image'],
        media: [pasted],
      });
    }),
  );
});

// Failure mode (#14999 review): a plugin's tool card enters the trace through
// `openToolCard`/`update`, the published plugin contract. A card its schema
// rejects (a section of no known kind) must not throw out of the plugin's
// call and break its run: the card ends failed with a bounded diagnostic
// naming the invalid field, never its value.
describe('a plugin tool card the schema rejects', () => {
  it.effect('records a failed card with a diagnostic instead of throwing', () =>
    Effect.gen(function* () {
      const events: StoredAgentEvent[] = [];
      const trace = agentTrace((event) =>
        Effect.sync(() => events.push(event)),
      );
      const card = yield* trace.openToolCard({
        toolName: 'plugin:probe',
        status: 'in_progress',
      });
      const malformed = {
        toolName: 'plugin:probe',
        card: { title: 'Probe', sections: [{ kind: 'gauge', label: 'x' }] },
        status: 'completed',
      };
      // cast: a plugin's JavaScript can hand the trace a card its types reject.
      yield* card.update(() => malformed as never);
      expect(events.at(-1)).toMatchObject({
        type: 'tool.end',
        status: 'failed',
        log: {
          toolName: 'plugin:probe',
          error: expect.stringContaining(
            'Malformed tool payload (invalid card',
          ),
        },
      });
    }),
  );
});

// Failure mode: a card opened while its tool runs showed only its name and
// input until the next update; the summary and output the log was opened
// with were lost (an agent CLI's first background-task snapshot, a Codex
// item's first state).
describe('a tool card opened in progress', () => {
  it.effect('states the summary and output it was opened with', () =>
    Effect.gen(function* () {
      const events: StoredAgentEvent[] = [];
      const trace = agentTrace((event) =>
        Effect.sync(() => events.push(event)),
      );
      yield* trace.openToolCard({
        toolName: 'plugin:probe',
        summary: '2 tasks',
        output: { tasks: ['a', 'b'] },
        status: 'in_progress',
      });
      expect(events.map(({ type }) => type)).toEqual([
        'tool.start',
        'tool.end',
      ]);
      expect(events[1]).toMatchObject({
        status: 'in_progress',
        log: { summary: '2 tasks', output: { tasks: ['a', 'b'] } },
      });
    }),
  );
});
