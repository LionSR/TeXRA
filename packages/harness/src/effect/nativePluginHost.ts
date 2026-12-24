/** What a native plugin's entry module (`harness.mjs`, loaded by
 *  `@tools/nativePlugins`) is, and what this process calls it with. */
// Third-party imports
import {
  Array as Arr,
  Cause,
  Clock,
  Config,
  Context,
  Data,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  Function as Fn,
  HashMap,
  HashSet,
  Layer,
  Option,
  Order,
  Predicate,
  PubSub,
  Queue,
  Record,
  Redacted,
  Ref,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
  String as Str,
  Struct,
  SubscriptionRef,
} from 'effect';

// Local imports
import type { Plugin } from '@tools/plugins';

import * as plugins from '../plugins.js';

/**
 * The modules of `effect` a native entry is handed, as this process loaded
 * them: those a plugin's tools, layers and programs are written with. A
 * fixed list, not the whole package: handing every module would keep all
 * of `effect` in every host's bundle, most of it nothing else uses.
 */
const EFFECT = Object.freeze({
  Array: Arr,
  Cause,
  Clock,
  Config,
  Context,
  Data,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  Function: Fn,
  HashMap,
  HashSet,
  Layer,
  Option,
  Order,
  Predicate,
  PubSub,
  Queue,
  Record,
  Redacted,
  Ref,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
  String: Str,
  Struct,
  SubscriptionRef,
});

/** What a native entry's default export is called with: this process's
 *  plugin authoring surface and the modules of its `effect` a plugin is
 *  written with. */
export interface NativePluginHost {
  /** `@texra-ai/worldline/plugins`, as this process loaded it. */
  readonly plugins: typeof plugins;
  /** `effect`'s authoring modules, as this process loaded them: `Effect`,
   *  `Context`, `Layer`, `Schema`, `Stream`, `Scope` and the data and
   *  concurrency modules beside them, by their `effect` names. */
  readonly effect: typeof EFFECT;
}

/** A native entry module (`harness.mjs`): its default export returns the
 *  plugin's fields. It names no `id`: the plugin is its installed plugin,
 *  under the name that plugin's manifest gives it. */
export interface NativeEntryModule {
  readonly default: (harness: NativePluginHost) => Omit<Plugin, 'id'>;
}

export const NATIVE_PLUGIN_HOST: NativePluginHost = Object.freeze({
  plugins,
  effect: EFFECT,
});
