/**
 * The models TeXRA runs: llm-zoo's registry without the entries it marks
 * deprecated or retired, those only OpenRouter serves, and those that cannot
 * call tools, which every run needs. Read once here, so nothing downstream
 * asks whether a model it holds is still served: a reference to one that is
 * not is an unknown model.
 */
import {
  MODEL_CONFIGS as REGISTRY,
  type ModelConfig,
  type ModelRef,
} from 'llm-zoo';

/** The models TeXRA runs, by reference, in registry order. */
export const MODEL_CONFIGS: Readonly<Record<ModelRef, ModelConfig>> =
  Object.freeze(
    Object.fromEntries(
      Object.entries(REGISTRY).filter(
        ([, config]) =>
          config.deprecated !== true &&
          config.retired !== true &&
          config.openRouterOnly !== true &&
          config.capabilities.supportsFunctionCalling,
      ),
    ),
  );
