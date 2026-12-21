/**
 * Browser-safe entry of `@texra-ai/llm`: the turn contract, model and provider
 * catalogs, route decisions, reasoning selection, turn cost, and `ModelError`.
 *
 * > **Guide:** Read [Model Layer (`@texra-ai/llm`)](/api/model-layer) for how
 * > catalog selection, route resolution, `prepareTurn` / `streamTurn`, and
 * > `ModelError` work together.
 *
 * ### Key exports by role
 *
 * - **Turn contract**: [`Model`](#model) (`prepareTurn`, `streamTurn`),
 *   [`TurnRequest`](#turnrequest),
 *   [`ResolvedTurn`](#resolvedturn), [`TurnEvent`](#turnevent),
 *   [`TurnResult`](#turnresult), and [`completedTurn`](#completedturn).
 * - **Model & provider catalogs**: [`selectModel`](#selectmodel),
 *   [`decideModelRoute`](#decidemodelroute),
 *   [`RouteFacts`](#routefacts) ([`OWN_KEY_ROUTE_FACTS`](#own_key_route_facts)),
 *   [`chooseReasoning`](#choosereasoning), and [`turnCost`](#turncost).
 * - **Structured failures & credentials**: [`ModelError`](#modelerror),
 *   [`ModelErrorFields`](#modelerrorfields), and
 *   [`CredentialStore`](#credentialstore).
 *
 * Binding a model to its wire protocol (`bindModel`) and running subscription
 * OAuth flows live in [`@texra-ai/llm/node`](./node).
 */

// The turn contract: request, result, events and the `Model` that runs a turn.
export {
  assistantMessageFromResult,
  completedTurn,
  ResolvedTurnSchema,
  ToolDefinitionSchema,
  TurnResultSchema,
} from './turn.js';
export type {
  BackgroundSubmission,
  FileUpload,
  Model,
  ResolvedTurn,
  TurnEvent,
  TurnRequest,
  TurnResult,
} from './turn.js';
export type { InputPart } from './api/parts.js';
export {
  endpointViolation,
  IMAGE_LIMITS,
  JsonObjectSchema,
  ModelOriginSchema,
  PROTOCOL_API_NAMES,
  sameModelOrigin,
  takesAudioType,
  takesImageInput,
  takesImageType,
  takesToolResultAudio,
  TurnProtocolSchema,
} from './protocol.js';
export type { ModelOrigin, TurnUsage } from './protocol.js';
export {
  AssistantMessageSchema,
  checkPreparedHistory,
  hostedDeadline,
  MessageSchema,
} from './message.js';
export type {
  AssistantMessage,
  Continuation,
  PreparedHistoryEntry,
} from './message.js';
export {
  ModelError,
  ModelErrorFieldsSchema,
  isAuthFailureStatus,
  persistentDeadlineExpired,
  BillingRouteSchema,
  PLAN_ROUTES,
  PlanRouteSchema,
  RemoteOperationSchema,
} from './errors.js';
export type {
  BillingRoute,
  ModelErrorFields,
  PlanRoute,
  RemoteOperation,
} from './errors.js';

// The llm-zoo catalog, so a consumer declares one dependency and one version.
export {
  DEFAULT_MODEL_CAPABILITIES,
  EFFORT_SCALE,
  hint,
  MODEL_CONFIGS,
  MODELS,
  ModelProvider,
  ReasoningEffort,
  requestRates,
} from 'llm-zoo';
export type { ModelConfig, ModelRef, ReasoningMode } from 'llm-zoo';
export { ReasoningEffortSchema } from 'llm-zoo/schemas';

// Credentials and the provider manifest over llm-zoo.
export {
  CredentialOriginSchema,
  envVar,
  SecretsFailed,
} from './providers/credentials.js';
export type {
  CredentialOrigin,
  CredentialStore,
  SecretsOperation,
} from './providers/credentials.js';
export {
  API_KEY_PATTERN_SOURCE,
  API_KEY_PROVIDER_IDS,
  BACKEND_PROTOCOLS,
  providerDisplayName,
} from './providers/providerPlugins.js';
export type {
  ApiKeyProviderId,
  BackendProviderId,
  RegionalBaseUrl,
  RegionalProviderId,
} from './providers/providerPlugins.js';
export {
  API_KEY_ENV_NAMES,
  apiKey,
  apiKeyEnvName,
  apiKeyOrigins,
  apiKeySecretName,
  apiKeyEntry,
  routedApiKeyProvider,
  exposeApiKey,
  hasUsableApiKey,
  isApiProvider,
} from './providers/apiProviders.js';
export type { ResolvedApiKey } from './providers/apiProviders.js';

// Choosing a model: selection, the route decision, reasoning and pricing.
export {
  modelConfig,
  modelRefOf,
  selectModel,
} from './models/modelSelection.js';
export type { SelectedModel } from './models/modelSelection.js';
export {
  codexBackendModelId,
  decideModelRoute,
  CHATGPT_SUBSCRIPTION_MAX_CONTEXT_WINDOW,
  isClaudeCodeModel,
  isCodexModel,
  isUnservedModel,
  kimiCodeServing,
  OWN_KEY_ROUTE_FACTS,
  resolveModelSource,
  routeConfig,
} from './models/modelRoute.js';
export type {
  KeyPlanRoute,
  CredentialRoute,
  ModelRoute,
  RouteFacts,
} from './models/modelRoute.js';
export {
  agentTurnLimit,
  chooseReasoning,
  nearestEffort,
  ReasoningChoiceError,
  reasoningOnRoute,
} from './models/reasoningChoice.js';
export type {
  ChooseReasoningOptions,
  ReasoningChoice,
  ReasoningRequest,
} from './models/reasoningChoice.js';
export { listCost, turnCost } from './models/turnCost.js';
