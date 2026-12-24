// Node imports
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

// Third-party imports
import { it } from '@effect/vitest';
import { Effect, Result, Stream } from 'effect';
import { afterEach, describe, expect, vi } from 'vitest';
import {
  assistantMessageFromResult,
  completedTurn,
  chooseReasoning,
  selectModel,
  MODEL_CONFIGS,
  turnCost,
  takesImageInput,
  type TurnRequest,
} from '@texra-ai/llm';
import { bindModel } from '@texra-ai/llm/node';
import { openaiResponsesModel } from '../../src/api/openaiResponses.js';
import { responsesContent } from '../../src/api/openaiResponsesCodec.js';
import type { OpenAIResponsesConfiguration } from '../../src/turn.js';

const CONFIG: OpenAIResponsesConfiguration = {
  protocol: 'openai-responses',
  requestedModel: 'synthetic-model',
  deployment: {
    endpoint: 'https://synthetic.invalid/v1',
    credentialScope: 'synthetic-account',
  },
  supportsDocumentInput: true,
  supportsAudioInput: false,
  allowedReasoningEfforts: [
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ],
  continuationInheritsInstructions: false,
  supportsForcedToolChoice: true,
  requestDialect: { kind: 'openai' },
  background: false,
  defaults: {
    temperature: 0.7,
    maxOutputTokens: 100,
    store: false,
    reasoning: { effort: 'high', mode: 'pro', summary: 'auto' },
    serviceTier: 'fast',
  },
};
const BACKGROUND: OpenAIResponsesConfiguration = {
  ...CONFIG,
  background: true,
  defaults: { ...CONFIG.defaults, store: true },
};
const REQUEST: TurnRequest = {
  messages: [
    { role: 'user', content: [{ kind: 'text', text: 'Compare two files.' }] },
  ],
  tools: [
    {
      name: 'read_file',
      description: 'Read a file.',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  ],
};
const REASONING = {
  type: 'reasoning',
  id: 'rs_1',
  status: 'completed',
  summary: [
    { type: 'summary_text', text: 'plan A' },
    { type: 'summary_text', text: 'plan B' },
  ],
  content: [{ type: 'reasoning_text', text: 'reported reasoning' }],
  encrypted_content: 'enc_complete',
};
const MESSAGE = {
  type: 'message',
  role: 'assistant',
  id: 'msg_1',
  status: 'completed',
  phase: 'commentary',
  content: [
    { type: 'output_text', text: 'I will check.', annotations: [] },
    { type: 'output_text', text: 'Then compare.', annotations: [] },
  ],
};
const CALLS = ['a', 'b'].map((path, index) => ({
  type: 'function_call',
  id: `fc_${index + 1}`,
  call_id: `call_${index + 1}`,
  status: 'completed',
  name: 'read_file',
  arguments: JSON.stringify({ path }),
}));
const OUTPUT = [REASONING, MESSAGE, ...CALLS];

function snapshot(
  output: object[],
  overrides: Record<string, unknown> = {},
): object {
  return {
    id: 'resp_1',
    object: 'response',
    model: 'returned-model',
    status: 'completed',
    output,
    usage: null,
    ...overrides,
  };
}
function events(output: object[], final: object = snapshot(output)): object[] {
  return [
    {
      type: 'response.created',
      response: snapshot([], { status: 'in_progress' }),
    },
    ...output.flatMap((item, index) => [
      { type: 'response.output_item.added', output_index: index, item },
      { type: 'response.output_item.done', output_index: index, item },
    ]),
    { type: 'response.completed', response: final },
  ];
}
function sse(frames: object[], startingAt = 0): string {
  return frames
    .map(
      (frame, sequence_number) =>
        `data: ${JSON.stringify({ ...frame, sequence_number: startingAt + sequence_number })}\n\n`,
    )
    .join('');
}
function response(frames: object[]): Response {
  return new Response(sse(frames), {
    headers: {
      'content-type': 'text/event-stream',
      'x-request-id': 'request_1',
    },
  });
}
function modelWith(fetch: typeof globalThis.fetch, configuration = CONFIG) {
  return openaiResponsesModel(configuration, {
    bearer: 'synthetic-not-a-secret',
    fetch,
  });
}

/** A 1x1 GIF of `frames` frames, as base64. */
const gif = (frames: number): string =>
  Buffer.from([
    ...Buffer.from('GIF89a'),
    ...[1, 0, 1, 0, 0, 0, 0],
    ...Array.from({ length: frames }, () => [
      ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0],
      ...[2, 2, 0x44, 0x01, 0],
    ]).flat(),
    0x3b,
  ]).toString('base64');

describe('native OpenAI Responses protocol', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Failure modes: a body cache key alone loses ChatGPT routing affinity;
  // top-level instructions miss the cache; a reused history can double the prefix.
  it.effect(
    'keeps one cacheable developer prefix and session across ChatGPT calls',
    () =>
      Effect.gen(function* () {
        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockImplementation(async () => response(events([MESSAGE])));
        const model = yield* modelWith(fetch, {
          ...CONFIG,
          requestDialect: { kind: 'chatgpt', toolNamespace: 'test' },
        });
        const request = {
          ...REQUEST,
          system: 'Standing rules',
          cacheKey: 'abc123',
        };
        const first = yield* model.prepareTurn(request);
        assert(first.mode === 'foreground');
        const reply = yield* completedTurn(model.streamTurn(first));
        const next = yield* model.prepareTurn({
          ...request,
          messages: [
            ...first.messages,
            assistantMessageFromResult(reply),
            { role: 'system', text: 'Updated rules' },
            ...REQUEST.messages,
          ],
        });
        assert(next.mode === 'foreground');
        yield* completedTurn(model.streamTurn(next));
        const prefix = [
          { role: 'developer', content: request.system },
          {
            role: 'user',
            content: [{ type: 'input_text', text: 'Compare two files.' }],
          },
        ];
        for (const [index, [, init]] of fetch.mock.calls.entries()) {
          const body = JSON.parse(String(init?.body));
          expect(new Headers(init?.headers).get('session-id')).toBe('abc123');
          expect(body.prompt_cache_key).toBe('abc123');
          expect(body.instructions).toBeUndefined();
          expect(body.input).toEqual(
            index === 0
              ? prefix
              : [
                  ...prefix,
                  MESSAGE,
                  { role: 'developer', content: 'Updated rules' },
                  prefix[1],
                ],
          );
        }
      }).pipe(Effect.scoped),
  );

  // Failure mode: a finished, billed reply that cannot be used records no usage.
  it.effect(
    'keeps the usage of a reply whose tool arguments are not JSON',
    () =>
      Effect.gen(function* () {
        const output = [{ ...CALLS[0], arguments: '{"path":' }];
        const usage = { input_tokens: 7, output_tokens: 3, total_tokens: 10 };
        const model = yield* modelWith(async () =>
          response(events(output, snapshot(output, { usage }))),
        );
        const turn = yield* model.prepareTurn(REQUEST);
        assert(turn.mode === 'foreground');
        const error = yield* Effect.flip(completedTurn(model.streamTurn(turn)));
        expect(error.usage).toMatchObject({ inputTokens: 7, outputTokens: 3 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    'does not repeat a response that reached its output limit inside a call',
    () =>
      Effect.gen(function* () {
        const cut = {
          ...CALLS[0],
          status: 'incomplete',
          arguments: '{"path":',
        };
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
          response([
            ...events([cut]).slice(0, -1),
            {
              type: 'response.incomplete',
              response: snapshot([cut], {
                status: 'incomplete',
                incomplete_details: { reason: 'max_output_tokens' },
                usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 },
              }),
            },
          ]),
        );
        const model = yield* modelWith(fetch);
        const turn = yield* model.prepareTurn(REQUEST);
        assert(turn.mode === 'foreground');
        const error = yield* Effect.flip(completedTurn(model.streamTurn(turn)));
        expect(error).toMatchObject({
          kind: 'provider-rejection',
          retryable: false,
          usage: { inputTokens: 5, outputTokens: 3 },
        });
      }),
  );

  it.effect(
    'rejects ambient header overrides and disables SDK diagnostic logging',
    () =>
      Effect.gen(function* () {
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          new Response('data: malformed-provider-data\n\n', {
            headers: { 'content-type': 'text/event-stream' },
          }),
        );
        const construct = () => modelWith(fetch);
        vi.stubEnv(
          'OPENAI_CUSTOM_HEADERS',
          'Authorization: Bearer other-account',
        );
        expect((yield* Effect.flip(construct())).message).toContain(
          'Ambient OpenAI',
        );
        expect(fetch).not.toHaveBeenCalled();
        vi.stubEnv('OPENAI_CUSTOM_HEADERS', '');
        vi.stubEnv('OPENAI_LOG', 'debug');
        const logs = (['debug', 'log', 'info', 'warn', 'error'] as const).map(
          (method) => vi.spyOn(console, method).mockImplementation(() => {}),
        );
        const model = yield* construct();
        const turn = yield* model.prepareTurn(REQUEST);
        assert(turn.mode === 'foreground');
        expect(
          yield* Effect.flip(completedTurn(model.streamTurn(turn))),
        ).toMatchObject({
          kind: 'provider-rejection',
        });
        for (const log of logs) expect(log).not.toHaveBeenCalled();
      }),
  );

  it.effect(
    'preserves grouped completed items, encrypted evidence and original tool IDs through a sparse terminal snapshot',
    () =>
      Effect.gen(function* () {
        const laterReasoning = {
          type: 'reasoning',
          id: 'rs_2',
          status: 'completed',
          summary: [],
          encrypted_content: 'enc_later',
        };
        const output = [...OUTPUT, laterReasoning];
        const frames = events(
          output,
          snapshot(
            [
              {
                type: REASONING.type,
                id: REASONING.id,
                summary: REASONING.summary,
                content: REASONING.content,
              },
              ...CALLS.slice(0, 1),
            ],
            {
              usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
            },
          ),
        );
        frames[1] = {
          type: 'response.output_item.added',
          output_index: 0,
          item: {
            ...REASONING,
            status: 'in_progress',
            summary: [],
            content: [],
            encrypted_content: 'enc_partial',
          },
        };
        frames.splice(4, 0, {
          type: 'response.output_text.delta',
          output_index: 1,
          item_id: 'msg_1',
          delta: 'I will check.',
        });
        // Adjacent summaries need a line break, but tokens within one must join.
        const summary = (index: number, delta: string) => ({
          type: 'response.reasoning_summary_text.delta',
          output_index: 0,
          item_id: REASONING.id,
          summary_index: index,
          delta,
        });
        frames.splice(
          2,
          0,
          summary(0, 'plan'),
          summary(0, ' A'),
          summary(1, 'plan B'),
        );
        // The ChatGPT backend's side-channel notice adds nothing to the turn.
        frames.splice(
          1,
          0,
          {
            type: 'response.metadata',
            metadata: { openai_chatgpt_moderation_metadata: {} },
          },
          // Nor does the transport's keepalive.
          { type: 'keepalive' },
        );
        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValueOnce(response(frames))
          .mockResolvedValueOnce(response(events([MESSAGE])));
        const model = yield* modelWith(fetch);
        const turn = yield* model.prepareTurn(REQUEST);
        assert(turn.mode === 'foreground');
        const collected = yield* Stream.runCollect(model.streamTurn(turn));
        expect(collected[0]).toMatchObject({
          kind: 'identified',
          providerResponseId: 'resp_1',
        });
        expect(collected.slice(1, -1)).toEqual([
          { kind: 'delta', part: 'reasoning', text: 'plan' },
          { kind: 'delta', part: 'reasoning', text: ' A' },
          { kind: 'delta', part: 'reasoning', text: '\nplan B' },
          { kind: 'delta', part: 'text', text: 'I will check.' },
        ]);
        const terminal = collected.at(-1);
        if (terminal?.kind !== 'completed')
          throw new Error('Missing completed response');
        expect(terminal.result).toMatchObject({
          finishReason: 'tool-calls',
          usage: { totalTokens: 15 },
          content: [
            {
              kind: 'reasoning',
              summary: [
                { kind: 'text', text: 'plan A' },
                { kind: 'text', text: 'plan B' },
              ],
              content: [{ kind: 'text', text: 'reported reasoning' }],
              evidence: { itemId: 'rs_1', encryptedContent: 'enc_complete' },
            },
            {
              kind: 'message',
              content: [
                { kind: 'text', text: 'I will check.' },
                { kind: 'text', text: 'Then compare.' },
              ],
              evidence: { itemId: 'msg_1', phase: 'commentary' },
            },
            {
              kind: 'local-call',
              providerCallId: 'call_1',
              argumentsText: '{"path":"a"}',
              evidence: { itemId: 'fc_1' },
            },
            {
              kind: 'local-call',
              providerCallId: 'call_2',
              argumentsText: '{"path":"b"}',
              evidence: { itemId: 'fc_2' },
            },
            {
              kind: 'reasoning',
              summary: [],
              evidence: { itemId: 'rs_2', encryptedContent: 'enc_later' },
            },
          ],
        });
        yield* model
          .prepareTurn({
            ...REQUEST,
            messages: [
              ...REQUEST.messages,
              {
                role: 'assistant',
                origin: terminal.result.requestedOrigin,
                content: terminal.result.content,
              },
              {
                role: 'tool',
                results: [
                  {
                    callOrdinal: 0,
                    status: 'success',
                    content: [{ kind: 'text', text: 'file text' }],
                  },
                  {
                    callOrdinal: 1,
                    status: 'error',
                    content: [{ kind: 'text', text: 'missing' }],
                  },
                ],
              },
            ],
          })
          .pipe(
            Effect.flatMap((turn) => {
              assert(turn.mode === 'foreground');
              return completedTurn(model.streamTurn(turn));
            }),
          );
        expect(
          JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).input,
        ).toEqual([
          {
            role: 'user',
            content: [{ type: 'input_text', text: 'Compare two files.' }],
          },
          ...output,
          {
            type: 'function_call_output',
            call_id: 'call_1',
            output: 'file text',
          },
          {
            type: 'function_call_output',
            call_id: 'call_2',
            output: 'Error: missing',
          },
        ]);
      }),
  );

  // A changed tool list invalidates earlier reasoning. A misplaced update
  // changes the turn it governs, and GPT-5.6 rejects updates altogether.
  it.effect(
    'keeps the original reasoning and tools across Astra switches and sends GPT-5.6 only its current effort',
    () =>
      Effect.gen(function* () {
        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockImplementation(async () => response(events([MESSAGE])));
        const body = (call: number) =>
          JSON.parse(String(fetch.mock.calls[call]?.[1]?.body));
        const user = (text: string) => ({
          role: 'user' as const,
          content: [{ kind: 'text' as const, text }],
        });
        const messages: TurnRequest['messages'][number][] = [];
        const send = Effect.fn(function* (
          id: string,
          continuation?: TurnRequest['continuation'],
        ) {
          const selected = selectModel(id);
          assert(selected);
          const reasoning = yield* Effect.fromResult(
            chooseReasoning(selected.config, selected.request),
          );
          const { model } = yield* bindModel({
            model: selected.config,
            route: {
              kind: 'api-key',
              plan: null,
              provider: 'openai',
              endpoint: 'https://api.openai.com/v1',
            },
            client: { name: 'Test', id: 'test' },
            bearer: 'synthetic-not-a-secret',
            options: { reasoning, fetch },
          });
          messages.push(user('next'));
          const turn = yield* model.prepareTurn({ messages, continuation });
          assert(turn.mode === 'foreground');
          const result = yield* completedTurn(model.streamTurn(turn));
          messages.push(assistantMessageFromResult(result));
          return result.continuation;
        });
        const astra = 'openai/gpt-6.3-astra';
        const high = astra + '@high';
        const persistent = astra + '+persistent';
        const initial = yield* send(high);
        assert(initial);
        const changed = yield* send(persistent, initial);
        assert(changed);
        yield* send(persistent, changed);
        yield* send(high);
        const next = {
          role: 'user',
          content: [{ type: 'input_text', text: 'next' }],
        };
        const toPersistent = {
          type: 'configuration_update',
          reasoning: { experimental: { persistent: { deadline: '24h' } } },
        };
        for (const index of [0, 1, 2, 3]) {
          expect(body(index).reasoning).toEqual({
            effort: 'high',
            summary: 'auto',
          });
          expect(body(index).tools).toEqual([{ type: 'clock' }]);
        }
        expect(body(1)).toMatchObject({
          previous_response_id: 'resp_1',
          input: [toPersistent, next],
        });
        expect(body(2).input).toEqual([next]);
        // A full replay after losing the stored response restores the update
        // once, before the same user message, and then changes back.
        expect(body(3).input).toEqual([
          next,
          MESSAGE,
          toPersistent,
          next,
          MESSAGE,
          next,
          MESSAGE,
          { type: 'configuration_update', reasoning: { effort: 'high' } },
          next,
        ]);
        messages.length = 0;
        yield* send(persistent);
        expect(body(4).reasoning).toEqual({
          ...toPersistent.reasoning,
          summary: 'auto',
        });
        expect(body(4).tools).toEqual([{ type: 'clock' }]);

        messages.length = 0;
        yield* send('openai/gpt-5.6-terra@high');
        yield* send('openai/gpt-5.6-terra@low');
        expect(body(6).reasoning.effort).toBe('low');
        expect(body(6).tools).toBeUndefined();
        expect(body(6).input).toEqual([next, MESSAGE, next]);
      }),
  );

  it.effect(
    "bills a receipt's 30-minute and 12-hour cache writes at their write rates",
    () =>
      Effect.gen(function* () {
        // OpenAI's prompt-caching guide: input counts reads and writes, and
        // a write bills 1.25x input for 30 minutes, 2.5x for 12 hours.
        const usage = {
          input_tokens: 12_000,
          input_tokens_details: {
            cached_tokens: 4000,
            cache_write_tokens: 7000,
            cache_write_tokens_details: {
              ttl_30m_tokens: 3000,
              ttl_12h_tokens: 4000,
            },
          },
          output_tokens: 1000,
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 13_000,
        };
        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValueOnce(
            response(events([MESSAGE], snapshot([MESSAGE], { usage }))),
          );
        const model = yield* modelWith(fetch);
        const turn = yield* model.prepareTurn(REQUEST);
        assert(turn.mode === 'foreground');
        const result = yield* completedTurn(model.streamTurn(turn));
        const priced = MODEL_CONFIGS['openai/gpt-6.1-sol'];
        assert(result.usage !== null && priced);
        // gpt-6.1-sol: $2 input, $0.10 cached, $2.50 and $5 writes, $10 output.
        expect(
          turnCost(
            { config: priced, billing: 'api-key', serviceTier: null },
            result.usage,
          ),
        ).toBeCloseTo(
          (1000 * 2 + 4000 * 0.1 + 3000 * 2.5 + 4000 * 5 + 1000 * 10) / 1e6,
          12,
        );
      }),
  );

  // Retrieval replays the opening snapshot. Its provisional counts must
  // neither lose the job at submission nor prevent reading its answer.
  it.effect(
    'keeps a running response through replay of invalid interim counts',
    () =>
      Effect.gen(function* () {
        const opening = {
          type: 'response.created',
          response: snapshot([], {
            status: 'in_progress',
            usage: { input_tokens: -1, output_tokens: 0 },
          }),
        };
        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValueOnce(response([opening]))
          .mockResolvedValueOnce(
            response([opening, ...events([MESSAGE]).slice(1)]),
          );
        const model = yield* modelWith(fetch, BACKGROUND);
        const turn = yield* model.prepareTurn({
          ...REQUEST,
          mode: 'background',
        });
        assert(model.background && turn.mode === 'background');
        const submission = yield* model.background.submit(turn);
        assert(submission.kind === 'accepted');
        expect(submission.operation.providerResponseId).toBe('resp_1');
        const result = yield* completedTurn(
          model.background.observe(turn, submission.operation, 10_000),
        );
        expect(result).toMatchObject({
          providerResponseId: 'resp_1',
          finishReason: 'stop',
        });
      }),
  );

  it.effect(
    'does not repeat a response that failed on a policy, and repeats a server error',
    () =>
      Effect.gen(function* () {
        for (const [code, retryable] of [
          ['bio_policy', false],
          ['server_error', true],
        ] as const) {
          const failed = {
            type: 'response.failed',
            response: snapshot([], {
              status: 'failed',
              error: { code, message: `failed: ${code}` },
              usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
            }),
          };
          const model = yield* modelWith(
            vi
              .fn<typeof globalThis.fetch>()
              .mockResolvedValueOnce(
                response([...events([]).slice(0, -1), failed]),
              )
              .mockResolvedValueOnce(response([failed]))
              .mockResolvedValueOnce(
                response([
                  {
                    ...failed,
                    response: {
                      ...failed.response,
                      usage: { input_tokens: -1, output_tokens: 2 },
                    },
                  },
                ]),
              ),
            BACKGROUND,
          );
          const turn = yield* model.prepareTurn(REQUEST);
          assert(turn.mode === 'foreground');
          const verdict = { retryable, usage: { totalTokens: 12 } };
          expect(
            yield* Effect.flip(completedTurn(model.streamTurn(turn))),
          ).toMatchObject(verdict);
          const background = yield* model.prepareTurn({
            ...REQUEST,
            mode: 'background',
          });
          assert(model.background && background.mode === 'background');
          expect(
            yield* Effect.flip(model.background.submit(background)),
          ).toMatchObject({
            ...verdict,
            operation: { providerResponseId: 'resp_1' },
            requestId: 'request_1',
          });
          const malformed = yield* Effect.flip(
            model.background.submit(background),
          );
          expect(malformed.retryable).toBe(retryable);
          expect(malformed.usage).toBeUndefined();
        }
      }),
  );

  // A multi-frame GIF: the protocol table, which the harness asks before it
  // offers an image, took it, and the codec refused it, failing the turn.
  it.effect('takes an image only where the codec sends it', () =>
    Effect.gen(function* () {
      for (const frames of [1, 2]) {
        const image = { mimeType: 'image/gif', base64: gif(frames) };
        const sent = yield* Effect.result(
          responsesContent(
            { kind: 'image', ...image },
            { accepted: false, fileIdFor: () => null },
          ),
        );
        expect(takesImageInput('openai-responses', image)).toBe(
          Result.isSuccess(sent),
        );
      }
    }),
  );
});
