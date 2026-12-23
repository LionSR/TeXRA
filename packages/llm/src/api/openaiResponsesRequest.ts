// Node imports
import { toUSVString } from 'node:util';

// Third-party imports
import { Effect, Schema } from 'effect';
import OpenAI from 'openai';

// Local imports - canonical model contract
import {
  type OpenAIResponsesConfiguration,
  type ResolvedTurn,
  type TurnResult,
} from '../turn.js';
import { turnInputs } from './turnInput.js';
import { onOpenAiEndpoint } from './responsesConfiguration.js';
import { invalidRequest, ModelError } from '../errors.js';
import { PERSISTENT_DEADLINE } from '../models/reasoningChoice.js';
import {
  finishResponsesTurn,
  responseHistory,
  responseInput,
} from './openaiResponsesLower.js';
import { refuseAmbientHeaders } from './transport.js';
import type { ResponseOrigin } from './openaiResponsesCodec.js';
import type { FileIdFor, UploadCache } from './uploadCache.js';
import type { SessionToken } from '../node.js';
import type { ResponseCreateParamsBase } from 'openai/resources/responses/responses';

/** Both Responses transports refuse an ambient header override the same way. */
export const refuseAmbientOpenAiHeaders = refuseAmbientHeaders(
  'OPENAI_CUSTOM_HEADERS',
  'Ambient OpenAI headers cannot override the selected deployment.',
);

/** Resolves controls before the request is built; a route with no output limit
 *  ignores the request's, and the lowering refuses a continuation on a
 *  route that does not store. No transport request is made here. */
export const responseRequests = (
  config: OpenAIResponsesConfiguration,
  origin: ResponseOrigin,
  uploads: UploadCache | null,
  background: boolean,
) =>
  turnInputs(
    origin,
    background,
    (author) => ({
      temperature: config.defaults.temperature,
      maxOutputTokens:
        config.defaults.maxOutputTokens === null
          ? null
          : (author.maxOutputTokens ?? config.defaults.maxOutputTokens),
      store: config.defaults.store,
      reasoning: config.defaults.reasoning,
      serviceTier: config.defaults.serviceTier,
      ...(onOpenAiEndpoint(config) && author.cacheKey !== undefined
        ? { promptCacheKey: author.cacheKey }
        : {}),
    }),
    uploads,
    (turn, fileIdFor, previous, encoded?: OpenAI.Responses.ResponseInput) =>
      responseRequestParameters(config, turn, fileIdFor, previous, encoded),
  );

const responseRequestParameters = Effect.fn('llm.responses.parameters')(
  function* (
    config: OpenAIResponsesConfiguration,
    turn: Extract<ResolvedTurn, { protocol: 'openai-responses' }>,
    fileIdFor: FileIdFor,
    previous?: ResolvedTurn['messages'],
    encoded?: OpenAI.Responses.ResponseInput,
  ) {
    const reasoning = turn.controls.reasoning;
    const persistent = reasoning?.mode === 'persistent';
    if (
      persistent !== (config.defaults.reasoning?.mode === 'persistent') ||
      (persistent && reasoning.effort !== null) ||
      (config.defaults.temperature === null &&
        turn.controls.temperature !== null) ||
      (config.defaults.maxOutputTokens === null &&
        turn.controls.maxOutputTokens !== null) ||
      (!turn.controls.store && turn.continuation !== undefined) ||
      (turn.controls.reasoning?.effort != null &&
        !config.allowedReasoningEfforts.includes(
          turn.controls.reasoning.effort,
        )) ||
      (turn.controls.toolChoice !== 'auto' && !config.supportsForcedToolChoice)
    )
      return yield* invalidRequest(
        'The prepared controls are unsupported by the selected route.',
      );
    const history = responseHistory(config, turn, previous);
    const { settings } = history;
    const {
      wireInput,
      prefix,
      encoded: input,
    } = yield* responseInput(
      turn,
      config,
      fileIdFor,
      history,
      previous,
      encoded,
    );
    // The request carries the conversation's first setting; the input
    // carries every change since as an update.
    const sent =
      settings === null || reasoning === null
        ? reasoning
        : { ...reasoning, ...settings.baseline };
    const sentPersistent = sent?.mode === 'persistent';
    const clock = settings?.clock ?? persistent;
    // A stored response keeps its reasoning, which the next request names by
    // id; OpenAI refuses to return it encrypted as well. A stateless request
    // carries its reasoning back encrypted. A compatible route sends `store`
    // only to ask for storage it defaults off.
    const storage: Pick<ResponseCreateParamsBase, 'store' | 'include'> = turn
      .controls.store
      ? { store: true }
      : config.requestDialect.kind === 'compatible'
        ? {}
        : { store: false, include: ['reasoning.encrypted_content'] };
    const parameters: ResponseCreateParamsBase = {
      model: turn.requestedModel,
      ...wireInput,
      ...(turn.controls.maxOutputTokens !== null
        ? { max_output_tokens: turn.controls.maxOutputTokens }
        : {}),
      ...storage,
      ...(turn.controls.temperature !== null
        ? { temperature: turn.controls.temperature }
        : {}),
      ...(turn.controls.serviceTier !== null
        ? { service_tier: turn.controls.serviceTier }
        : {}),
      ...(turn.controls.promptCacheKey !== undefined
        ? { prompt_cache_key: turn.controls.promptCacheKey }
        : {}),
      ...(sent !== null
        ? {
            reasoning: {
              ...(sent.effort !== null ? { effort: sent.effort } : {}),
              ...(sentPersistent
                ? {
                    experimental: {
                      persistent: { deadline: PERSISTENT_DEADLINE.wire },
                    },
                  }
                : sent.mode === 'pro'
                  ? { mode: sent.mode }
                  : {}),
              ...(sent.summary !== null ? { summary: sent.summary } : {}),
            },
          }
        : {}),
      ...(turn.tools.length > 0 || clock
        ? {
            tools: [
              ...(clock ? [{ type: 'clock' as const }] : []),
              ...groupedTools(
                config.requestDialect,
                turn.tools.map((tool): OpenAI.Responses.FunctionTool => {
                  if (config.requestDialect.kind !== 'compatible')
                    return { type: 'function', ...tool, strict: false };
                  const vendorTool: Omit<
                    OpenAI.Responses.FunctionTool,
                    'strict'
                  > = { type: 'function', ...tool };
                  // The vendor endpoints take no `strict`, which the OpenAI
                  // typings require; the SDK sends the body as written.
                  // cast: a FunctionTool without `strict`.
                  return vendorTool as OpenAI.Responses.FunctionTool;
                }),
              ),
            ],
            // OpenAI's default, stated so a compatible endpoint takes it too.
            parallel_tool_calls: true,
            tool_choice:
              turn.controls.toolChoice === 'auto'
                ? ('auto' as const)
                : {
                    type: 'function' as const,
                    name: turn.controls.toolChoice.name,
                  },
          }
        : {}),
    };
    const chatgpt = config.requestDialect.kind === 'chatgpt';
    if (turn.system !== undefined) {
      if (chatgpt) {
        // GPT-6.2+ appends top-level instructions after the cacheable input.
        // Keep standing instructions first, outside the reusable message encoding.
        parameters.input = [
          { role: 'developer', content: turn.system },
          ...wireInput.input,
        ];
      } else if (
        !config.continuationInheritsInstructions ||
        wireInput.previous_response_id === undefined
      ) {
        parameters.instructions = turn.system;
      }
    }
    // ChatGPT routes HTTP cache reads by session-id, not the body key alone.
    // Run IDs pass through unchanged; SDK callers may supply arbitrary text.
    const key = turn.controls.promptCacheKey;
    return {
      parameters,
      headers:
        chatgpt && key !== undefined
          ? { 'session-id': encodeURIComponent(toUSVString(key)) }
          : undefined,
      encoded: input,
      finalize: (result: TurnResult) =>
        Effect.succeed(finishResponsesTurn(history, turn, result, prefix)),
    };
  },
);

// A renewed credential retries the same request on a new connection.
export type ResponseRequest = Effect.Success<
  ReturnType<typeof responseRequestParameters>
>;

/** The function tools, inside the route's one namespace when it requires one. */
const groupedTools = (
  dialect: OpenAIResponsesConfiguration['requestDialect'],
  tools: OpenAI.Responses.FunctionTool[],
): OpenAI.Responses.Tool[] =>
  dialect.kind !== 'chatgpt'
    ? tools
    : [
        {
          type: 'namespace',
          name: dialect.toolNamespace,
          description: 'The tools this agent can call.',
          tools,
        },
      ];

/** A bearer token, as a header value takes one. */
const BearerTokenSchema = Schema.String.check(Schema.isMinLength(1)).check(
  Schema.isPattern(/^[^\r\n]+$/),
);

/** The token `bearer` holds now, checked as a header value. */
const tokenOf = (bearer: string | SessionToken) =>
  (typeof bearer === 'string' ? Effect.succeed(bearer) : bearer.current).pipe(
    Effect.flatMap((token) =>
      Effect.mapError(
        Schema.decodeUnknownEffect(BearerTokenSchema)(token),
        () =>
          invalidRequest(
            'The Responses credential is not a single-line token.',
          ),
      ),
    ),
  );

/**
 * Send `request` with `bearer`'s token. A session token the provider
 * rejects is handed back once and the request sent again on the next one;
 * the rejected request was not billed, and a second rejection stands.
 */
export const authorized = <A, R>(
  bearer: string | SessionToken,
  request: (token: string) => Effect.Effect<A, ModelError, R>,
): Effect.Effect<A, ModelError, R> =>
  Effect.gen(function* () {
    // Reading and handing back the token hold nothing, so they stay
    // interruptible where the caller masks the request (a connection's
    // scoped acquisition): a stalled renewal never holds up cancellation.
    const current = tokenOf(bearer).pipe(Effect.interruptible);
    const token = yield* current;
    if (typeof bearer === 'string') return yield* request(token);
    return yield* request(token).pipe(
      Effect.catchIf(
        (error) => error.kind === 'authentication',
        () =>
          Effect.gen(function* () {
            yield* bearer.rejected(token).pipe(Effect.interruptible);
            return yield* request(yield* current);
          }),
      ),
    );
  });

/** The `Authorization` header a request sends `token` in. */
export const bearerHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
});

/**
 * The SDK client for one selected Responses deployment: no retries, no
 * ambient organization. A request names its token in its own headers
 * (`bearerHeaders`); the client's own key serves the calls that set none:
 * transcription and the WebSocket handshake.
 */
export const openaiClient = (
  endpoint: string,
  bearer: string | SessionToken,
  fetch?: typeof globalThis.fetch,
) =>
  new OpenAI({
    // A session's requests each carry their token; this one is never sent.
    apiKey: typeof bearer === 'string' ? bearer : 'per-request',
    baseURL: endpoint,
    fetch,
    maxRetries: 0,
    organization: null,
    project: null,
    logLevel: 'off',
  });
