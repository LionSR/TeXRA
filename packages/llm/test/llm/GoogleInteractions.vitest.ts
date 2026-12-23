// Node imports
import assert from 'node:assert/strict';
import { once } from 'node:events';

// Third-party imports
import { it } from '@effect/vitest';
import { Deferred, Effect, Exit, Fiber, Result, Schema, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { beforeEach, describe, expect, vi } from 'vitest';
import {
  completedTurn,
  modelConfig,
  ReasoningEffort,
  RemoteOperationSchema,
  type TurnRequest,
} from '@texra-ai/llm';
import { configurationFor } from '../../src/api/configuration.js';
import { googleInteractionsModel } from '../../src/api/googleInteractions.js';
import { judgedModel } from '../../src/api/verdict.js';

const REQUEST: TurnRequest = {
  system: 'Use both tools.',
  messages: [
    {
      role: 'user',
      content: [
        { kind: 'text', text: 'go' },
        {
          kind: 'image',
          mimeType: 'image/png',
          base64: 'AA==',
        },
        { kind: 'audio', mimeType: 'audio/mp3', base64: 'TQ==' },
        { kind: 'video', mimeType: 'video/mp4', base64: 'Vg==' },
        { kind: 'document', mimeType: 'application/pdf', base64: 'UA==' },
      ],
    },
  ],
  tools: ['search', 'fetch'].map((name) => ({
    name,
    description: name,
    parameters: { type: 'object', properties: {} },
  })),
};

function response(events: unknown[]): Response {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  );
}

describe('canonical Google Interactions protocol', () => {
  const fetchModel = vi.fn<typeof fetch>();
  const configuredModel = () =>
    googleInteractionsModel(
      {
        protocol: 'google-interactions',
        requestedModel: 'gemini-test',
        deployment: {
          endpoint: 'https://synthetic.invalid',
          credentialScope: 'test-account',
        },
        defaults: {
          maxOutputTokens: 2048,
          store: true,
          thinkingLevel: 'high',
        },
      },
      { apiKey: 'synthetic-key', fetch: fetchModel },
    );
  /** The Request the model sent on fetch call `index`. */
  const sentRequest = (index: number): Request => {
    const input = fetchModel.mock.calls[index]?.[0];
    if (!(input instanceof Request)) {
      throw new Error(`fetch call ${index} was not sent a Request`);
    }
    return input;
  };

  beforeEach(() => {
    fetchModel.mockReset().mockImplementation(async () =>
      response([
        {
          event_type: 'interaction.created',
          interaction: { id: 'int_2', object: 'interaction' },
        },
        {
          event_type: 'interaction.completed',
          interaction: { id: 'int_2', status: 'completed' },
        },
      ]),
    );
  });

  it.effect(
    'submits once, polls signed tool calls, and replays their canonical results',
    () =>
      Effect.gen(function* () {
        const configured = configuredModel();
        const turn = yield* configured.prepareTurn({
          ...REQUEST,
          mode: 'background',
        });
        assert(
          turn.mode === 'background' && turn.protocol === 'google-interactions',
        );
        const background = configured.background;
        assert(background);
        const operation = Schema.decodeUnknownSync(RemoteOperationSchema)({
          origin: {
            protocol: turn.protocol,
            codecVersion: turn.codecVersion,
            requestedModel: turn.requestedModel,
            deployment: turn.deployment,
          },
          providerResponseId: 'int_1',
        });
        fetchModel.mockImplementationOnce(async () =>
          Response.json({
            id: 'int_1',
            status: 'queued',
            model: 'gemini-returned',
            // Unusable interim counts must not lose the running job.
            usage: { total_input_tokens: -1 },
          }),
        );
        expect(yield* background.submit(turn)).toEqual({
          kind: 'accepted',
          operation,
        });
        const submitted = yield* Effect.promise(() => sentRequest(0).json());
        expect(submitted).toMatchObject({
          background: true,
          stream: false,
          store: true,
          input: [
            {
              type: 'user_input',
              content: [
                { type: 'text', text: 'go' },
                {
                  type: 'image',
                  data: 'AA==',
                  mime_type: 'image/png',
                },
                { type: 'audio', data: 'TQ==', mime_type: 'audio/mp3' },
                {
                  type: 'video',
                  data: 'Vg==',
                  mime_type: 'video/mp4',
                  processing: 'static',
                },
                {
                  type: 'document',
                  data: 'UA==',
                  mime_type: 'application/pdf',
                },
              ],
            },
          ],
        });
        const firstPoll = yield* Deferred.make<void>();
        fetchModel.mockImplementationOnce(async () => {
          Deferred.doneUnsafe(firstPoll, Effect.void);
          return Response.json({
            id: 'int_1',
            status: 'in_progress',
            model: 'gemini-returned',
          });
        });
        fetchModel.mockImplementationOnce(async () =>
          Response.json({
            id: 'int_1',
            status: 'requires_action',
            // Google names the alias while the work runs and the model it
            // resolved to once it ends.
            model: 'gemini-3.8-flash',
            steps: [
              // A GET echoes the interaction's input, include_input or not.
              {
                type: 'user_input',
                content: [{ type: 'text', text: 'go' }],
              },
              {
                type: 'thought',
                summary: [{ type: 'text', text: 'plan' }],
                signature: 'sig_b',
              },
              {
                type: 'model_output',
                content: [{ type: 'text', text: 'thinking done' }],
              },
              {
                type: 'function_call',
                id: 'call_1',
                name: 'search',
                arguments: { q: 'one' },
                signature: 'sig_call',
              },
              {
                type: 'function_call',
                id: 'call_2',
                name: 'fetch',
                arguments: { u: 'two' },
              },
            ],
            usage: {
              total_input_tokens: 12,
              total_output_tokens: 8,
              total_tokens: 27,
              total_cached_tokens: 3,
              total_thought_tokens: 2,
              total_tool_use_tokens: 5,
            },
          }),
        );
        const observation = yield* Stream.runCollect(
          background.observe(turn, operation, 10_000),
        ).pipe(Effect.forkChild);
        yield* Deferred.await(firstPoll);
        yield* TestClock.adjust('5 seconds');
        const events = yield* Fiber.join(observation);
        expect(events.map((event) => event.kind)).toEqual([
          'identified',
          'completed',
        ]);
        const completed = events.at(-1);
        assert(completed?.kind === 'completed');
        expect(completed.result).toMatchObject({
          providerResponseId: 'int_1',
          finishReason: 'tool-calls',
          usage: {
            inputTokens: 12,
            // Google states its 2 thought tokens beside its 8 output tokens.
            outputTokens: 10,
            totalTokens: 27,
            cachedInputTokens: 3,
            cacheWriteTokens: null,
            reasoningTokens: 2,
            toolUsePromptTokens: 5,
          },
        });
        expect(completed.result.continuation).toMatchObject({
          coveredMessages: 2,
          anchor: { interactionId: 'int_1', coveredSteps: 5 },
        });
        const replay = yield* configured.prepareTurn({
          ...REQUEST,
          continuation: completed.result.continuation,
          messages: [
            ...REQUEST.messages,
            {
              role: 'assistant',
              origin: completed.result.requestedOrigin,
              content: completed.result.content,
            },
            {
              role: 'tool',
              results: [0, 1].map((callOrdinal) => ({
                callOrdinal,
                status: 'success' as const,
                content: [
                  { kind: 'text' as const, text: 'ok' },
                  {
                    kind: 'image' as const,
                    mimeType: 'image/png',
                    base64: 'AQ==',
                  },
                ],
              })),
            },
          ],
        });
        assert(replay.mode === 'foreground');
        yield* completedTurn(configured.streamTurn(replay));
        // The observed turn anchors the next round: its steps are the ones
        // the interaction already holds, so the replay sends only what
        // follows them.
        const replayed = yield* Effect.promise(() => sentRequest(3).json());
        expect(replayed).toMatchObject({
          background: false,
          stream: true,
          previous_interaction_id: 'int_1',
          input: [
            {
              type: 'function_result',
              call_id: 'call_1',
              result: [
                { type: 'text', text: 'ok' },
                {
                  type: 'image',
                  data: 'AQ==',
                  mime_type: 'image/png',
                },
              ],
            },
            { type: 'function_result', call_id: 'call_2' },
          ],
        });
        expect(
          fetchModel.mock.calls
            .slice(1, 3)
            .every(
              ([url]) =>
                url instanceof Request &&
                url.url.includes('include_input=false'),
            ),
        ).toBe(true);
      }),
  );

  // Failure mode: after a checkpoint followed by EOF, the SDK can issue a
  // second billed request despite maxRetries: 0. A turn must fail at that
  // boundary so its caller alone decides whether to issue another request.
  it.effect('does not resume a dropped stream through an SDK checkpoint', () =>
    Effect.gen(function* () {
      fetchModel.mockImplementationOnce(async () =>
        response([
          {
            event_type: 'interaction.created',
            interaction: { id: 'int_1', status: 'in_progress' },
          },
          {
            event_type: 'interaction.status_update',
            interaction_id: 'int_1',
            status: 'in_progress',
            continuation_token: 'synthetic-checkpoint',
          },
        ]),
      );
      const configured = configuredModel();
      const turn = yield* configured.prepareTurn(REQUEST);
      assert(turn.mode === 'foreground');
      const failure = yield* Effect.flip(
        completedTurn(configured.streamTurn(turn)),
      );
      expect(fetchModel).toHaveBeenCalledTimes(1);
      expect(failure).toMatchObject({
        kind: 'provider-rejection',
        message: 'Google ended without an identified terminal result.',
      });
    }),
  );

  // Failure mode: a stream that stops at Google's per-request decode limit
  // needs another billed request with its continuation token; the turn
  // fails without a resend, since an unchanged resend stops there again.
  it.effect('distinguishes a decode limit from a retryable failure', () =>
    Effect.gen(function* () {
      const interaction = {
        id: 'int_1',
        status: 'requires_continuation',
        continuation_token: 'synthetic-token',
        usage: { total_tokens: 12 },
      };
      fetchModel.mockImplementationOnce(async () =>
        response([
          {
            event_type: 'interaction.created',
            interaction: { id: 'int_1', status: 'in_progress' },
          },
          { event_type: 'interaction.completed', interaction },
        ]),
      );
      const configured = configuredModel();
      const turn = yield* configured.prepareTurn(REQUEST);
      assert(turn.mode === 'foreground');
      const failure = yield* Effect.flip(
        completedTurn(configured.streamTurn(turn)),
      );
      expect(fetchModel).toHaveBeenCalledTimes(1);
      const stopped = {
        kind: 'provider-rejection',
        retryable: false,
        message: expect.stringContaining('decode limit'),
        usage: { totalTokens: 12 },
      };
      expect(failure).toMatchObject(stopped);
      fetchModel.mockImplementationOnce(async () => Response.json(interaction));
      const background = yield* configured.prepareTurn({
        ...REQUEST,
        mode: 'background',
      });
      assert(configured.background && background.mode === 'background');
      expect(
        yield* Effect.flip(configured.background.submit(background)),
      ).toMatchObject({
        ...stopped,
        operation: { providerResponseId: 'int_1' },
      });
      fetchModel.mockImplementationOnce(async () =>
        Response.json({
          id: 'int_2',
          status: 'failed',
          usage: { total_tokens: -1 },
        }),
      );
      const rejected = yield* Effect.flip(
        configured.background.submit(background),
      );
      expect(rejected.retryable).toBe(true);
      expect(rejected.usage).toBeUndefined();
    }),
  );

  // Failure mode: Google's `incomplete` is a completed interaction whose
  // output stopped short (its `max_output_tokens`); failing it would resend
  // a request that stops at the same limit, where the other protocols end
  // such a turn with its output and a `length` finish.
  it.effect('ends an incomplete interaction as a length finish', () =>
    Effect.gen(function* () {
      fetchModel.mockImplementationOnce(async () =>
        response([
          {
            event_type: 'interaction.created',
            interaction: { id: 'int_1', status: 'in_progress' },
          },
          {
            event_type: 'step.start',
            index: 0,
            step: { type: 'model_output', content: [] },
          },
          {
            event_type: 'step.delta',
            index: 0,
            delta: { type: 'text', text: 'cut sh' },
          },
          { event_type: 'step.stop', index: 0 },
          {
            event_type: 'interaction.completed',
            interaction: { id: 'int_1', status: 'incomplete' },
          },
        ]),
      );
      const configured = configuredModel();
      const turn = yield* configured.prepareTurn(REQUEST);
      assert(turn.mode === 'foreground');
      const result = yield* completedTurn(configured.streamTurn(turn));
      expect(result).toMatchObject({
        providerResponseId: 'int_1',
        finishReason: 'length',
        content: [{ kind: 'message' }],
      });
      expect(JSON.stringify(result.content)).toContain('cut sh');
    }),
  );

  // Failure mode: the SDK reports our own abort of a pending request as its
  // `APIUserAbortError`, which carries no cause. Joining that request after
  // an interruption must not raise the abort as an independent defect.
  it.effect('ends an interrupted background request as an interruption', () =>
    Effect.gen(function* () {
      const configured = configuredModel();
      const turn = yield* configured.prepareTurn({
        ...REQUEST,
        mode: 'background',
      });
      assert(
        turn.mode === 'background' && turn.protocol === 'google-interactions',
      );
      const background = configured.background;
      assert(background);
      const sent = yield* Deferred.make<void>();
      fetchModel.mockImplementationOnce(async (input) => {
        assert(input instanceof Request);
        Deferred.doneUnsafe(sent, Effect.void);
        if (!input.signal.aborted) await once(input.signal, 'abort');
        throw input.signal.reason;
      });
      const submit = yield* Effect.forkChild(background.submit(turn));
      yield* Deferred.await(sent);
      yield* Fiber.interrupt(submit);
      const exit = yield* Fiber.await(submit);
      expect(Exit.hasDies(exit)).toBe(false);
      expect(Exit.hasInterrupts(exit)).toBe(true);
    }),
  );

  // Failure mode: a Gemini effort the Interactions request names
  // (`xhigh`) must reach it as itself, not fall back to `high`.
  it('sends a Gemini xhigh effort as the xhigh thinking level', () => {
    const model = modelConfig('google/gemini-4-hydrogen');
    assert(model);
    const bound = configurationFor({
      model,
      route: {
        kind: 'api-key',
        endpoint: 'https://synthetic.invalid',
        provider: 'google',
        plan: null,
      },
      bearer: 'synthetic-key',
      client: { name: 'Synthetic', id: 'synthetic' },
      options: {
        reasoning: {
          thinking: true,
          effort: ReasoningEffort.XHIGH,
          mode: null,
        },
      },
    });
    assert(Result.isSuccess(bound));
    const { configuration } = bound.success;
    assert(configuration.protocol === 'google-interactions');
    expect(configuration.defaults.thinkingLevel).toBe('xhigh');
  });

  // Failure mode: judging a cancellation refusal must not turn the
  // lifecycle's explicit non-retryable result into a retryable rejection.
  // Google's gateway answers before the Interactions API does, with a list of
  // one error. The SDK's decoded `error` drops it, so only the raw body says
  // that the key was refused and why.
  it.effect("reads the reply of Google's gateway, a list of one error", () =>
    Effect.gen(function* () {
      const message = 'API key not valid. Please pass a valid API key.';
      fetchModel.mockImplementationOnce(async () =>
        Response.json(
          [
            {
              error: {
                code: 400,
                message,
                status: 'INVALID_ARGUMENT',
                details: [
                  {
                    '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                    reason: 'API_KEY_INVALID',
                    domain: 'googleapis.com',
                  },
                ],
              },
            },
          ],
          { status: 400 },
        ),
      );
      const configured = judgedModel(configuredModel(), 'api-key');
      const turn = yield* configured.prepareTurn(REQUEST);
      assert(turn.mode === 'foreground');
      const failure = yield* configured
        .streamTurn(turn)
        .pipe(Stream.runDrain, Effect.flip);

      expect(failure).toMatchObject({
        kind: 'authentication',
        status: 400,
        retryable: false,
        message,
      });
    }),
  );

  it.effect('keeps a completed cancellation target non-retryable', () =>
    Effect.gen(function* () {
      const configured = judgedModel(configuredModel(), 'api-key');
      const turn = yield* configured.prepareTurn({
        ...REQUEST,
        mode: 'background',
      });
      const background = configured.background;
      assert(background);
      const operation = Schema.decodeUnknownSync(RemoteOperationSchema)({
        origin: turn,
        providerResponseId: 'int_1',
      });
      fetchModel.mockImplementationOnce(async () =>
        Response.json({ id: 'int_1', status: 'completed' }),
      );
      expect(yield* Effect.flip(background.cancel(operation))).toMatchObject({
        kind: 'provider-rejection',
        retryable: false,
        operation,
        message:
          'The background response int_1 was not cancelled; it is completed.',
      });
    }),
  );
});
