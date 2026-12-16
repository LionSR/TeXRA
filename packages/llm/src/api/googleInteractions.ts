// Third-party imports
import { GoogleGenAI, type Interactions } from '@google/genai';
import { Effect, Ref, Result, Schema, Stream } from 'effect';

// Local imports - canonical model contract
import {
  anchoredPrefix,
  anchorResponseId,
  coveredPrefix,
  type VerifiedPrefix,
} from './continuation.js';
import {
  completedTurn,
  type GoogleInteractionsConfiguration,
  type Model,
  type ResolvedTurn,
  type TurnResult,
  backgroundCapable,
} from '../turn.js';
import { assembleTurn } from './assembleTurn.js';
import { turnInputs } from './turnInput.js';
import {
  COMPLETED_STATUSES,
  CONTINUATION_STATUS,
  IN_FLIGHT_STATUSES,
  WireCompletedStepSchema,
  WireEventSchema,
  WireInteractionSchema,
  WireSnapshotStepsSchema,
  WireStreamInteractionSchema,
  WireUsageSchema,
} from './googleInteractionsWire.js';
import { replayableHistory, systemUpdateText } from '../message.js';
import { originOf, takesImageInput, type ModelOrigin } from '../protocol.js';
import {
  ModelError,
  remoteOperation,
  sdkModelError,
  type RemoteOperation,
} from '../errors.js';
import { backgroundLifecycle } from './background.js';
import {
  decodeStreamEvent,
  decodeWireOrFail,
  ownedAbortSafeRequest,
  parseOutboundToolArguments,
  pullStream,
  readerAbortSignal,
  wireFail as fail,
} from './transport.js';
import type { InputPart, Part, PartEvent } from './parts.js';

const GOOGLE_PREFIX_DOMAIN = 'texra-google-interactions-prefix-v1';

const lowerInputPart = Effect.fnUntraced(function* (part: InputPart) {
  if (part.kind === 'text') {
    return { type: 'text', text: part.text } satisfies Interactions.TextContent;
  }
  const mimeType = part.mimeType.split(';', 1)[0].trim().toLowerCase();
  if (part.kind !== 'document' && !mimeType.startsWith(`${part.kind}/`)) {
    return yield* new ModelError({
      kind: 'invalid-request',
      message: 'Google media kind disagrees with its MIME type.',
    });
  }
  const data = { data: part.base64, mime_type: part.mimeType };
  switch (part.kind) {
    case 'image': {
      if (!takesImageInput('google-interactions', { ...part, mimeType }))
        return yield* new ModelError({
          kind: 'invalid-request',
          message:
            'Google takes PNG, JPEG, WEBP, GIF, HEIC, HEIF, BMP and TIFF images; this image attachment is none of those.',
        });
      return { type: 'image', ...data } satisfies Interactions.ImageContent;
    }
    case 'audio':
      if (['audio/l16', 'audio/alaw', 'audio/mulaw'].includes(mimeType)) {
        return yield* new ModelError({
          kind: 'invalid-request',
          message:
            'Raw Google audio requires channel and sample-rate metadata outside the implemented input vocabulary.',
        });
      }
      return { type: 'audio', ...data } satisfies Interactions.AudioContent;
    case 'video':
      return {
        type: 'video',
        ...data,
        // Agentic processing requires additional signed hosted-result content.
        processing: 'static',
      } satisfies Interactions.VideoContent;
    case 'document':
      return {
        type: 'document',
        ...data,
      } satisfies Interactions.DocumentContent;
  }
});

/** The messages from entry `from` on as Interactions steps. */
const lowerMessages = Effect.fn('llm.google.lowerMessages')(function* (
  messages: ResolvedTurn['messages'],
  origin: ModelOrigin,
  from = 0,
  prefix?: readonly Interactions.Step[],
) {
  const steps = prefix?.slice() ?? [];
  // A following context update or user message can extend the last
  // input. Keep the copy used by earlier requests unchanged.
  const last = steps.at(-1);
  if (last?.type === 'user_input')
    steps[steps.length - 1] = { ...last, content: last.content?.slice() };
  for (const message of yield* replayableHistory(messages, origin, from)) {
    if (message.role === 'system' || message.role === 'user') {
      // A context update and the user turns beside it form one input.
      const previous = steps.at(-1);
      const content: Interactions.Content[] =
        previous?.type === 'user_input' ? (previous.content ??= []) : [];
      if (previous?.type !== 'user_input')
        steps.push({ type: 'user_input', content });
      if (message.role === 'system')
        content.push({ type: 'text', text: systemUpdateText(message.text) });
      else
        for (const part of message.content)
          content.push(yield* lowerInputPart(part));
    } else if (message.role === 'tool') {
      // A function result takes text and images alone; a document, audio or
      // video a tool attached is accepted in a user turn only, so those parts
      // follow the results in one user_input step, each named by its call.
      const carried: Interactions.Content[] = [];
      for (const { call, result } of message.answered) {
        const content: Array<
          Interactions.TextContent | Interactions.ImageContent
        > = [];
        for (const input of result.content) {
          const part = yield* lowerInputPart(input);
          if (part.type === 'text' || part.type === 'image') content.push(part);
          else carried.push({ type: 'text', text: `From ${call.name}:` }, part);
        }
        steps.push({
          type: 'function_result',
          call_id: call.providerCallId,
          name: call.name,
          ...(result.status === 'error' ? { is_error: true } : {}),
          result: content,
        });
      }
      if (carried.length > 0)
        steps.push({ type: 'user_input', content: carried });
    } else {
      // The history carries reasoning and evidence only from this origin,
      // and no Google part carries evidence beside its reasoning.
      for (const part of message.content) {
        switch (part.kind) {
          case 'message': {
            if (part.content.some((child) => child.kind !== 'text')) {
              return yield* new ModelError({
                kind: 'invalid-request',
                message: 'Google requires ordinary text message groups.',
              });
            }
            steps.push({
              type: 'model_output',
              content: part.content.map(({ text }) => ({ type: 'text', text })),
            });
            break;
          }
          case 'reasoning':
            if (part.content !== undefined) {
              return yield* new ModelError({
                kind: 'invalid-request',
                message: 'Google reasoning needs supported thought evidence.',
              });
            }
            steps.push({
              type: 'thought',
              summary: part.summary.map(({ text }) => ({ type: 'text', text })),
              ...(part.evidence?.kind ===
              'google-interactions-thought-signature'
                ? { signature: part.evidence.signature }
                : {}),
            });
            break;
          case 'local-call':
            steps.push({
              type: 'function_call',
              id: part.providerCallId,
              name: part.name,
              arguments: yield* parseOutboundToolArguments(part.argumentsText),
            });
            break;
          default:
            // A new part kind fails to compile here, not drops silently.
            part satisfies never;
        }
      }
    }
  }
  return steps;
});

const HttpFailureSchema = Schema.Struct({
  status: Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 599 })),
  // The reply's headers, so a 429's `retry-after` reaches the resend.
  headers: Schema.optional(Schema.instanceOf(Headers)),
  // The raw reply the SDK keeps; it names a refused key, which is a 400.
  body: Schema.optional(Schema.String),
});

/**
 * Google's reason for a key it does not accept (`google.rpc.ErrorInfo`),
 * sent with a 400 rather than a 401.
 */
const INVALID_KEY_REASON = '"API_KEY_INVALID"';

function sdkFailure(cause: unknown): ModelError {
  // The pinned Interactions SDK does not export its HTTP error constructors.
  const decoded = Schema.decodeUnknownResult(HttpFailureSchema)(cause);
  const http = Result.getOrUndefined(decoded);
  return sdkModelError(
    cause,
    http && {
      ...http,
      credentialRejected: http.body?.includes(INVALID_KEY_REASON) ?? false,
    },
    'The Google transport failed.',
  );
}

/** A Google SDK request under Effect's own abort signal, without SDK
 *  retries. */
const googleRequest = <A>(
  request: (
    options: NonNullable<Parameters<GoogleGenAI['interactions']['get']>[2]>,
  ) => Promise<A>,
): Effect.Effect<A, ModelError> =>
  ownedAbortSafeRequest(
    (signal) => request({ maxRetries: 0, fetchOptions: { signal } }),
    sdkFailure,
  );

type GoogleTurn = Extract<ResolvedTurn, { protocol: 'google-interactions' }>;

function createInput(turn: GoogleTurn, inputSteps: Interactions.Step[]) {
  return {
    model: turn.requestedModel,
    input: inputSteps,
    system_instruction: turn.system,
    store: turn.controls.store,
    tools: turn.tools.map((tool) => ({
      type: 'function' as const,
      ...tool,
    })),
    generation_config: {
      max_output_tokens: turn.controls.maxOutputTokens,
      thinking_level: turn.controls.thinkingLevel,
      thinking_summaries: 'auto',
      tool_choice:
        turn.controls.toolChoice === 'auto'
          ? 'auto'
          : {
              allowed_tools: {
                mode: 'any',
                tools: [turn.controls.toolChoice.name],
              },
            },
    },
    ...(turn.continuation
      ? {
          previous_interaction_id: turn.continuation.anchor.interactionId,
        }
      : {}),
  } satisfies Omit<
    Interactions.CreateModelInteractionParamsNonStreaming,
    'stream' | 'background'
  >;
}

/** Open a canonical part; re-encode snapshot arguments until streamed deltas replace them. */
const stepPart = Effect.fn('llm.google.stepPart')(function* (
  step: typeof WireCompletedStepSchema.Type,
): Effect.fn.Return<Part, ModelError> {
  switch (step.type) {
    case 'thought':
      return {
        kind: 'reasoning',
        summary: (step.summary ?? []).map(({ text }) => ({
          kind: 'text',
          text,
        })),
        evidence:
          step.signature === undefined
            ? null
            : {
                kind: 'google-interactions-thought-signature',
                signature: step.signature,
              },
      };
    case 'model_output':
      if ((step.content?.length ?? 0) > 1)
        return yield* new ModelError({
          kind: 'invalid-request',
          message: 'Google returned unsupported assistant content.',
        });
      return {
        kind: 'message',
        content: (step.content ?? []).map(({ text }) => ({
          kind: 'text',
          text,
        })),
      };
    case 'function_call':
      return {
        kind: 'local-call',
        providerCallId: step.id,
        name: step.name,
        argumentsText:
          step.arguments === undefined ? '' : JSON.stringify(step.arguments),
      };
  }
});

/** A reported usage receipt; an absent one leaves the last in place. */
const usageParts = (
  usage: typeof WireUsageSchema.Type | undefined,
): PartEvent[] =>
  usage === undefined
    ? []
    : [
        {
          kind: 'usage',
          usage: {
            inputTokens: usage.total_input_tokens ?? null,
            outputTokens: usage.total_output_tokens ?? null,
            totalTokens: usage.total_tokens ?? null,
            cachedInputTokens: usage.total_cached_tokens ?? null,
            cacheWriteTokens: null,
            reasoningTokens: usage.total_thought_tokens ?? null,
            toolUsePromptTokens: usage.total_tool_use_tokens ?? null,
          },
        },
      ];

const interactionEnd = (
  interaction: typeof WireStreamInteractionSchema.Type,
): PartEvent[] => [
  {
    kind: 'identity',
    id: interaction.id || null,
    model: interaction.model ?? null,
  },
  ...usageParts(interaction.usage),
  {
    kind: 'finish',
    finishReason:
      interaction.status === 'requires_action' ? 'tool-calls' : 'stop',
  },
];

/** A step delta as the part it grows: text, summary, signature or arguments. */
function deltaPart(
  index: number,
  delta: Extract<
    typeof WireEventSchema.Type,
    { event_type: 'step.delta' }
  >['delta'],
): PartEvent {
  switch (delta.type) {
    case 'text':
      return { kind: 'append', index, channel: 'text', text: delta.text };
    case 'thought_summary':
      return {
        kind: 'append',
        index,
        channel: 'summary',
        text: delta.content.text,
      };
    case 'arguments_delta':
      return {
        kind: 'append',
        index,
        channel: 'arguments',
        text: delta.arguments,
      };
    case 'thought_signature':
      return {
        kind: 'evidence',
        index,
        evidence: {
          kind: 'google-interactions-thought-signature',
          signature: delta.signature,
        },
      };
  }
}

/**
 * One interaction's events as parts. Whether a stored interaction named its
 * id is the assembly's to refuse (`allowMissingResponseId`).
 */
function googleWire() {
  let done = false;
  return Effect.fnUntraced(function* (
    raw: unknown,
  ): Effect.fn.Return<PartEvent[], ModelError> {
    const event = yield* decodeStreamEvent(
      'Google',
      WireEventSchema,
      'Google returned malformed stream data.',
      raw,
    );
    if (done)
      return yield* fail(
        'Google emitted data after its completed interaction.',
      );
    switch (event.event_type) {
      case 'interaction.created':
      case 'interaction.completed': {
        const interaction = event.interaction;
        // The stream takes content only from complete start/delta/stop cycles.
        if (interaction.steps !== undefined)
          return yield* fail(
            'Google terminal step snapshots are not supported by this streaming codec.',
            'invalid-request',
          );
        if (event.event_type === 'interaction.created')
          return [
            {
              kind: 'identity',
              id: interaction.id || null,
              model: interaction.model ?? null,
            },
            ...usageParts(interaction.usage),
          ];
        done = true;
        // Finishing needs another billed request carrying the
        // continuation token, which this one-request turn does not send;
        // the same request resent would stop at the same limit.
        if (event.interaction.status === CONTINUATION_STATUS)
          return yield* new ModelError({
            kind: 'provider-rejection',
            retryable: false,
            message:
              'Google stopped the response at its per-request decode limit; continuing it is not supported.',
          });
        if (!COMPLETED_STATUSES.includes(event.interaction.status))
          return yield* fail(
            'Google ended without an authoritative completed turn.',
          );
        return interactionEnd(event.interaction);
      }
      case 'interaction.status_update':
        return [
          { kind: 'identity', id: event.interaction_id || null, model: null },
        ];
      case 'error':
        return yield* new ModelError({
          kind: 'provider-rejection',
          message: 'Google reported a failed interaction.',
          cause: event,
        });
      case 'step.start':
        return [
          {
            kind: 'open',
            index: event.index,
            part: yield* stepPart(event.step),
          },
        ];
      case 'step.stop':
        return [
          ...usageParts(event.usage),
          { kind: 'close', index: event.index },
        ];
      case 'step.delta':
        return [
          ...usageParts(event.metadata?.total_usage),
          deltaPart(event.index, event.delta),
        ];
    }
  });
}

/**
 * A fingerprint fixes the exact messages, origin and system input. Keep
 * the step count of the last verified prefix on this binding. An imported
 * prefix still goes through the normal lowering, including all tool arguments.
 */
function googleHistory(origin: ModelOrigin) {
  // A stateless turn resends all steps. Reuse those already lowered on
  // this binding while the verified, immutable messages remain live.
  const replayed = new WeakMap<
    GoogleTurn['messages'],
    readonly Interactions.Step[]
  >();
  let known:
    | { fingerprint: string; length: number; endsInInput: boolean }
    | undefined;

  const invocationInput = Effect.fn('llm.google.invocationInput')(function* (
    turn: GoogleTurn,
    earlier = turn.messages,
  ) {
    const continuation = turn.continuation;
    let previous: typeof known;
    let prefix: VerifiedPrefix | undefined;
    if (continuation) {
      prefix = coveredPrefix(GOOGLE_PREFIX_DOMAIN, origin, turn, continuation);
      if (prefix && turn.controls.store) {
        const fingerprint = continuation.prefixFingerprint;
        if (known?.fingerprint !== fingerprint) {
          const steps = yield* lowerMessages(
            turn.messages.slice(0, prefix.length),
            origin,
          );
          known = {
            fingerprint,
            length: steps.length,
            endsInInput: steps.at(-1)?.type === 'user_input',
          };
        }
        previous = known;
      }
      if (
        previous?.length !== continuation.anchor.coveredSteps ||
        turn.messages
          .slice(continuation.coveredMessages)
          .some((message) => message.role === 'assistant')
      )
        return yield* new ModelError({
          kind: 'invalid-request',
          message:
            'The Google continuation does not cover this exact history and system input.',
        });
    }
    const cached = turn.controls.store ? undefined : replayed.get(earlier);
    const steps = yield* lowerMessages(
      turn.messages,
      origin,
      cached ? earlier.length : continuation?.coveredMessages,
      cached,
    );
    if (!turn.controls.store) replayed.set(turn.messages, steps);
    return {
      turn,
      steps,
      prefix,
      // An imported prefix ending in user input may join the next step.
      sent: previous?.endsInInput
        ? undefined
        : (previous?.length ?? 0) + steps.length,
    };
  });

  const withContinuation = Effect.fn('llm.google.continuation')(function* (
    turn: GoogleTurn,
    result: TurnResult,
    input?: { sent: number | undefined; prefix: VerifiedPrefix | undefined },
  ) {
    const interactionId = anchorResponseId(result);
    if (!turn.controls.store || interactionId === null) return result;
    const sent = result.content.length > 0 ? input?.sent : undefined;
    const { reply, ...covered } = anchoredPrefix(
      GOOGLE_PREFIX_DOMAIN,
      origin,
      turn,
      result.content,
      sent === undefined ? undefined : input?.prefix,
    );
    let coveredSteps: number;
    if (sent !== undefined) {
      // Each completed Google output contributes one step per part.
      coveredSteps = sent + result.content.length;
    } else {
      // A background observation may start after the request was sent.
      // With no output, the last input may still join the next turn.
      const steps = yield* lowerMessages([...turn.messages, reply], origin);
      if (steps.length === 0 || steps.at(-1)?.type === 'user_input')
        return result;
      coveredSteps = steps.length;
    }
    known = {
      fingerprint: covered.prefixFingerprint,
      length: coveredSteps,
      endsInInput: false,
    };
    const continuation: TurnResult['continuation'] = {
      origin: { ...origin, protocol: turn.protocol },
      ...covered,
      anchor: { interactionId, coveredSteps },
    };
    return { ...result, continuation };
  });
  return { invocationInput, withContinuation };
}

/** Direct Gemini Interactions protocol; it owns neither history nor local tools. */
export const googleInteractionsModel = Effect.fn('llm.google.model')(function* (
  config: GoogleInteractionsConfiguration,
  transport: { readonly apiKey: string; readonly fetch?: typeof fetch },
): Effect.fn.Return<Model, ModelError> {
  if (!transport.apiKey)
    return yield* new ModelError({
      kind: 'invalid-request',
      message: 'Google Interactions requires an explicit API key.',
    });
  const origin = originOf(config);
  const { invocationInput, withContinuation } = googleHistory(origin);
  const client = new GoogleGenAI({
    enterprise: false,
    apiKey: transport.apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      baseUrl: config.deployment.endpoint,
      fetch: transport.fetch,
    },
  });

  const supportsBackground = backgroundCapable(config);
  const { prepareTurn, wire, preparedInput } = turnInputs(
    origin,
    supportsBackground,
    // A background turn on a binding that does not store is refused
    // before this: such a binding has no `background` member.
    (input) => ({
      maxOutputTokens: input.maxOutputTokens ?? config.defaults.maxOutputTokens,
      store: config.defaults.store,
      thinkingLevel: config.defaults.thinkingLevel,
    }),
    null,
    (turn, _files, earlier) => invocationInput(turn, earlier),
  );

  const streamTurn: Model['streamTurn'] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const {
          turn,
          steps: inputSteps,
          ...history
        } = yield* wire(input, 'foreground');
        let reader: ReadableStreamDefaultReader<unknown> | undefined =
          undefined;
        const signal = yield* readerAbortSignal(() => reader);
        const source = yield* Effect.tryPromise({
          try: () =>
            client.interactions.create(
              {
                ...createInput(turn, inputSteps),
                background: false,
                stream: true,
                // This codec owns one response. SDK continuation starts
                // separately billed requests even with maxRetries: 0.
                automatic_continuation: false,
              },
              { maxRetries: 0, fetchOptions: { signal } },
            ),
          catch: sdkFailure,
        });
        reader = source.getReader();
        const body = reader;
        return assembleTurn(
          pullStream(() => body.read(), sdkFailure).pipe(
            Stream.mapEffect(googleWire()),
          ),
          {
            origin,
            provider: 'Google',
            allowMissingResponseId: !turn.controls.store,
            finalize: (result) => withContinuation(turn, result, history),
          },
        );
      }),
    );
  const snapshot = Effect.fn('llm.google.snapshot')(function* (
    raw: unknown,
    operation: RemoteOperation,
  ) {
    const invalid =
      'Google returned a malformed or mismatched interaction snapshot.';
    const parsed = yield* decodeWireOrFail(WireInteractionSchema, invalid, raw);
    if (parsed.id !== operation.providerResponseId) return yield* fail(invalid);
    return parsed;
  });
  const completedSnapshot = Effect.fn('llm.google.completedSnapshot')(
    function* (interaction: typeof WireInteractionSchema.Type) {
      if (!COMPLETED_STATUSES.includes(interaction.status)) {
        return yield* new ModelError({
          kind: 'provider-rejection',
          message: `Google background interaction ended with status ${interaction.status}.`,
        });
      }
      const steps = yield* decodeWireOrFail(
        WireSnapshotStepsSchema,
        'Google returned malformed or unsupported completed steps.',
        interaction.steps,
      );
      const parts = yield* Effect.forEach(steps, (step, index) =>
        Effect.map(stepPart(step), (part): PartEvent[] => [
          { kind: 'open', index, part },
          { kind: 'close', index },
        ]),
      );
      // The identity leads, so a failing step names the returned model.
      const [identity, ...end] = interactionEnd(interaction);
      const batch = [identity, ...parts.flat(), ...end];
      return yield* completedTurn(
        assembleTurn(Stream.make(batch), { origin, provider: 'Google' }),
      );
    },
  );
  const lifecycle = backgroundLifecycle({
    origin,
    submit: Effect.fnUntraced(function* (turn, learned) {
      if (!turn.controls.store)
        return yield* new ModelError({
          kind: 'invalid-request',
          message:
            'Google background execution requires an enabled route and store:true.',
        });
      const { steps: inputSteps } = yield* wire(turn, 'background');
      const raw = yield* googleRequest((options) =>
        client.interactions.create(
          { ...createInput(turn, inputSteps), background: true, stream: false },
          options,
        ),
      );
      // Retain a real accepted identifier even if later snapshot validation fails.
      const identity = yield* decodeWireOrFail(
        Schema.Struct({ id: Schema.NonEmptyString }),
        'Google returned no background interaction identifier.',
        raw,
      );
      const operation = remoteOperation(origin, identity.id);
      yield* Ref.set(learned, { operation });
      const interaction = yield* snapshot(raw, operation);
      yield* Ref.set(learned, { operation, model: interaction.model });
      return IN_FLIGHT_STATUSES.includes(interaction.status)
        ? undefined
        : yield* completedSnapshot(interaction);
    }),
    observe: {
      poll: Effect.fnUntraced(function* (operation, learned) {
        const raw = yield* googleRequest((options) =>
          client.interactions.get(
            operation.providerResponseId,
            { stream: false, include_input: false },
            options,
          ),
        );
        const interaction = yield* snapshot(raw, operation);
        const { model } = yield* Ref.get(learned);
        // The newest name wins: Google names an alias such as
        // `gemini-flash-latest` while the work runs and the model it resolved
        // to (`gemini-3.8-flash`) once it completes.
        const returned = interaction.model ?? model;
        yield* Ref.set(learned, { operation, model: returned });
        return IN_FLIGHT_STATUSES.includes(interaction.status)
          ? undefined
          : yield* completedSnapshot({ ...interaction, model: returned });
      }),
    },
    cancel: (operation) =>
      googleRequest((options) =>
        client.interactions.cancel(
          operation.providerResponseId,
          undefined,
          options,
        ),
      ).pipe(
        Effect.flatMap((raw) => snapshot(raw, operation)),
        Effect.map((interaction) => interaction.status),
      ),
    finalize: (turn, result) =>
      withContinuation(turn, result, preparedInput(turn)),
  });
  const background = supportsBackground ? lifecycle : undefined;
  return Object.freeze({
    prepareTurn,
    streamTurn,
    ...(background === undefined ? {} : { background }),
  });
});
