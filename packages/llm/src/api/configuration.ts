/**
 * The wire configuration one binding sends: the vendor rules that turn a
 * catalog model, its route and the caller's plain options into the request
 * fields each protocol takes. Every vendor quirk the package knows lives in
 * this table and the Responses vendors' (`responsesConfiguration.ts`), so a
 * caller never spells a wire field.
 */
import { Result, Schema } from 'effect';
import { ReasoningEffort, type ModelConfig } from 'llm-zoo';

import { invalidRequest, ModelError, PLAN_ROUTES } from '../errors.js';
import { routeConfig } from '../models/modelRoute.js';
import { chooseReasoning, wireReasoning } from '../models/reasoningChoice.js';
import { BACKEND_PROTOCOLS } from '../providers/providerPlugins.js';
import {
  onOpenAiEndpoint,
  responsesConfiguration,
} from './responsesConfiguration.js';
import {
  type ConfigurationOf,
  type ModelConfiguration,
  ThinkingLevelSchema,
  backgroundCapable,
} from '../turn.js';
import type { BindSpec } from '../node.js';

type HttpProtocol = ModelConfiguration['protocol'];

/** A bind's options with their defaults applied. */
type Options = Required<
  Omit<NonNullable<BindSpec['options']>, 'fetch' | 'temperature'>
> &
  Pick<NonNullable<BindSpec['options']>, 'fetch' | 'temperature'>;

/** What every protocol case reads, computed once per bind. */
export interface Facts {
  /** The bind's options, every one defaulted. */
  readonly options: Options;
  readonly route: BindSpec['route'];
  readonly client: BindSpec['client'];
  readonly config: ModelConfig;
  /** Requested model and deployment; a route addressed under another name overrides the model. */
  readonly base: {
    readonly requestedModel: string;
    readonly deployment: {
      readonly endpoint: string;
      readonly credentialScope: string;
    };
  };
  /** The request controls the protocol cases default from; a case that
   *  clamps or fixes one sets its own value instead. */
  readonly controls: {
    readonly maxOutputTokens: number;
    /** Null where the request takes no temperature: the route then sends none. */
    readonly temperature: number | null;
  };
  /** The effort values the route accepts on the wire (see {@link wireReasoning}). */
  readonly acceptedEfforts: readonly ReasoningEffort[];
  /** The effort the route sends for the bind's reasoning (see {@link wireReasoning}). */
  readonly effort: ReasoningEffort | null;
}

/**
 * One configuration builder per protocol. The mapped key set is the
 * exhaustiveness: a protocol added to `ModelConfiguration` and left out here
 * does not compile, and each entry is checked against that protocol's shape.
 */
const CONFIGURE: {
  readonly [P in HttpProtocol]: (facts: Facts) => ConfigurationOf<P>;
} = {
  'anthropic-messages': ({ base, controls, options }) => {
    const choice = options.reasoning;
    return {
      ...base,
      protocol: 'anthropic-messages',
      defaults: {
        maxOutputTokens: controls.maxOutputTokens,
        thinking: choice.thinking
          ? { mode: 'adaptive', display: 'summarized' }
          : { mode: 'disabled' },
        // Anthropic has no `none` or `minimal`: off is the thinking switch.
        effort:
          choice.effort === ReasoningEffort.NONE ||
          choice.effort === ReasoningEffort.MINIMAL
            ? null
            : choice.effort,
        cache: '5m',
      },
    };
  },
  'openai-responses': responsesConfiguration,
  'google-interactions': ({ base, controls, options }) => {
    const { effort } = options.reasoning;
    return {
      ...base,
      protocol: 'google-interactions',
      defaults: {
        maxOutputTokens: controls.maxOutputTokens,
        // Server-side conversation state is the user's choice: on, Google
        // holds the conversation and each round sends only the new turn
        // (and background execution becomes reachable); off, every round
        // resends the full transcript and nothing is retained.
        store: options.serverState,
        // A level Interactions does not name is sent as `high`.
        thinkingLevel: Schema.is(ThinkingLevelSchema)(effort) ? effort : 'high',
      },
    };
  },
};

/** The protocol each backend provider serves, by provider id. */
const PROTOCOL_OF: Readonly<Partial<Record<string, HttpProtocol>>> =
  BACKEND_PROTOCOLS;

/**
 * What `spec` binds: the config its route runs, its options with their
 * defaults, and the configuration they make on the provider's protocol.
 */
export function configurationFor(spec: BindSpec): Result.Result<
  {
    readonly config: ModelConfig;
    readonly options: Options;
    readonly configuration: ModelConfiguration;
  },
  ModelError
> {
  const { route } = spec;
  const config = routeConfig(spec.model, route);
  const protocol = PROTOCOL_OF[config.provider];
  if (protocol === undefined)
    return Result.fail(
      invalidRequest(`No protocol serves ${config.provider} models.`),
    );
  // The model's default reasoning on the route, unless the spec names one;
  // a default the route cannot carry is the spec's invalid request.
  const given = spec.options ?? {};
  let { reasoning } = given;
  if (reasoning === undefined) {
    const chosen = chooseReasoning(config, {}, { route });
    if (Result.isFailure(chosen))
      return Result.fail(invalidRequest(chosen.failure.message));
    reasoning = chosen.success;
  }
  if (
    reasoning.mode === 'persistent' &&
    (!config.modes?.includes('persistent') ||
      config.reasoning === undefined ||
      route.kind !== 'api-key' ||
      reasoning.effort !== null ||
      !reasoning.thinking)
  )
    return Result.fail(
      invalidRequest(
        'Persistent reasoning requires a supported API model with no fixed effort.',
      ),
    );
  const options: Options = {
    maxOutputTokens: given.maxOutputTokens ?? config.maxOutputTokens,
    temperature: given.temperature,
    reasoning,
    serverState: given.serverState ?? false,
    fastTier: given.fastTier ?? false,
    webSocket: given.webSocket ?? false,
    background: given.background ?? false,
    fetch: given.fetch,
  };
  // A request that does not think is sampled at the caller's temperature;
  // a route that refuses one says so in its own configuration.
  const sampled = !options.reasoning.thinking;
  // A session's scope is named by its plan, a key's by its kind: the name a
  // stored turn's deployment carries, so a continuation still matches it.
  const [credentialProvider, credentialName] =
    route.kind === 'api-key'
      ? [route.provider, route.kind]
      : [PLAN_ROUTES[route.plan].provider, route.plan];
  const onRoute = wireReasoning(config);
  const configuration = CONFIGURE[protocol]({
    options,
    route,
    client: spec.client,
    config,
    base: {
      requestedModel: config.id,
      deployment: {
        endpoint: spec.route.endpoint,
        // A non-secret name of the credential route.
        credentialScope: `${credentialProvider}:${credentialName}`,
      },
    },
    controls: {
      maxOutputTokens: options.maxOutputTokens,
      temperature: sampled ? (options.temperature ?? null) : null,
    },
    acceptedEfforts: onRoute.acceptedEfforts,
    effort: onRoute.wireEffort(options.reasoning),
  });
  // The harness prepares attachments from the bound route's capabilities.
  return Result.succeed({
    config:
      configuration.protocol === 'openai-responses'
        ? {
            ...config,
            capabilities: {
              ...config.capabilities,
              supportsNativePdf: configuration.supportsDocumentInput,
              supportsNativeAudio: configuration.supportsAudioInput,
            },
          }
        : config,
    options,
    configuration,
  });
}

/** Whether the configuration takes a tool choice naming one function. */
export function forcedToolChoice(configuration: ModelConfiguration): boolean {
  switch (configuration.protocol) {
    case 'openai-responses':
      return configuration.supportsForcedToolChoice;
    case 'google-interactions':
      return true;
    case 'anthropic-messages':
      return false;
  }
}

/**
 * Whether the binding serves Responses over its persistent WebSocket: the
 * caller's opt-in, on OpenAI's own API endpoint (a user's own
 * endpoint may not speak it, and the ChatGPT plan's requests are HTTP
 * streams), and never for turns that go out as background work.
 */
export function servesWebSocket(
  options: Options,
  configuration: ModelConfiguration,
): boolean {
  return (
    configuration.protocol === 'openai-responses' &&
    options.webSocket &&
    !(options.background && backgroundCapable(configuration)) &&
    configuration.requestDialect.kind === 'openai' &&
    onOpenAiEndpoint(configuration)
  );
}
