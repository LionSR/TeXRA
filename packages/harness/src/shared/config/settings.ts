// Third-party imports
import {
  Cause,
  Context,
  Effect,
  Exit,
  Result,
  Schema,
  type Stream,
} from 'effect';

// Local imports
import { withLogChannel } from '@logger/effectLog';
import { writeLogLine } from '@logger/logSink';
import { type AppSignals, emitAppSignal } from '@shared/appSignals';
import type {
  SettingRow,
  SettingsCatalog,
  StateKey,
} from '@shared/state/stateSettings';
import type { ValuesChange } from '@shared/session/valueFamily';

const CHANNEL = 'settings';

/**
 * `Settings`: every read and write of a setting, which the config files
 * store, and the typed reads and writes of an application-state key, which
 * SQLite stores.
 *
 * A setting answers for the `ConfigProvider` the caller holds as data: a tool
 * call's `call.roots.config`, a run's `SessionRoots`, a host command's
 * `session.roots.config`. The value is that project's rather than that of
 * whichever roots the calling fiber happens to carry.
 *
 * A reader names the row itself (`Settings.get(config, ROW)`), and the row's
 * schema types the value. The read uses the row the provider's catalog holds
 * under the same key (`config.catalog`), so an app's default for a harness
 * row applies; a row the catalog does not list reads by its own schema.
 */

const ConfigTargetSchema = Schema.Literals(['global', 'workspace', 'local']);
/**
 * Where a config write lands. `workspace` is the project's committable
 * config file (TeXRA's `.texra/config.json`), which a cloned repository
 * controls; `local` is this
 * user's private file for the workspace, under the storage root and never in
 * the project; `global` is the user's file for every workspace.
 */
export type ConfigTarget = typeof ConfigTargetSchema.Type;

/**
 * A configuration write the store refused. Every implementation bottoms out in
 * `JsonStore`, so the reasons are that store's: a filesystem error under the
 * config path, or a config file whose contents are no longer a JSON object.
 *
 * {@link ConfigProvider.update} raises it as the failure of the write itself,
 * so a caller inside a program composes the write rather than adopting a
 * rejection it cannot type.
 */
export class ConfigWriteFailed extends Schema.TaggedError<ConfigWriteFailed>()(
  'ConfigWriteFailed',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/**
 * Platform configuration provider interface.
 */
export interface ConfigProvider {
  /**
   * The stored value of the first scope that answers for `key` under the
   * provider's scope rule (the project file, the user's file for the
   * workspace for a `local` row, the global file); `undefined` when none
   * stores it. A row's default is its schema's, which `Settings` applies.
   *
   * It is synchronous because some readers cannot wait for an Effect: a
   * tool's `prompt` callback, the approval `policy` callback, the VS Code status bar's paint, the host
   * snapshot's projection and the CLI's startup rows, read before its
   * runtime exists. A read is cheap: each scope's JSON store it consults
   * (workspace, global, and local for a local row) stats its file (inode,
   * mtime, size) and re-reads it only when that changed, so another
   * process's edit is seen without a watcher.
   *
   * It casts: the value it returns is whatever the store holds. A reader
   * that needs the value checked, or the default of an absent one, reads
   * through `Settings.get`, which safe-parses the stored value against the
   * row's schema; a hand-edited
   * `"false"` in a boolean row is a truthy string here and silently means
   * the opposite.
   * Nothing may cache what either read returns: a setting the user changes
   * mid-process is read on the next call.
   *
   * Keys are relative to `catalog.namespace` (`memory.enabled`), which the
   * provider adds to every key it stores.
   */
  get<T>(key: string): T;
  /**
   * Persist one value to the target's store. The write is an `Effect` so it
   * composes directly into the caller's program: the store's own write is an
   * Effect, and a Promise face here could only be an injected runner that
   * executes that Effect on the caller's behalf.
   */
  update<T>(
    key: string,
    value: T,
    target?: ConfigTarget,
  ): Effect.Effect<void, ConfigWriteFailed>;
  /** The setting rows this provider resolves against: the harness's and
   *  its host's, built once per composition. */
  readonly catalog: SettingsCatalog;
}

/** An authoritative state read failed; absence is a successful read. */
export class StateReadFailed extends Schema.TaggedError<StateReadFailed>()(
  'StateReadFailed',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** A host or database refused an application-state write. */
export class StateWriteFailed extends Schema.TaggedError<StateWriteFailed>()(
  'StateWriteFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** A present stored value its key's schema does not decode. */
export class StateValueInvalid extends Schema.TaggedError<StateValueInvalid>()(
  'StateValueInvalid',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/**
 * Application state read from its authority when the Effect executes. A read
 * answers the stored JSON as `unknown`; readers go through `Settings` with
 * the key's `StateKey`, which decodes and encodes it. Updates
 * finish after commit. A change that depends on current values goes through
 * `modify`, never a `get` then an `update`: the settings surfaces do not
 * serialize their messages, and hosts in separate processes share one store.
 */
export interface StateStore {
  get(key: string): Effect.Effect<unknown, StateReadFailed>;
  update(key: string, value: unknown): Effect.Effect<void, StateWriteFailed>;
  /**
   * Read-modify-write of `keys` as one step at the store's authority:
   * `change` sees their stored values and answers its result with the next
   * value of every key (`undefined` deletes it), with its result alone to
   * write nothing, or refuses with its own error and nothing is written.
   */
  modify<K extends string, A, E = never>(
    keys: readonly K[],
    change: ValuesChange<K, unknown, A, E>,
  ): Effect.Effect<A, E | StateWriteFailed>;
}

/** The global state store, and what changes in it. */
export interface AppStateStore extends StateStore {
  /**
   * Emits as subscribed, then whenever one of `keys` may have been written,
   * by this process or by another sharing the store: a reader re-reads the
   * keys on each.
   */
  changes(keys: readonly string[]): Stream.Stream<void>;
}

/**
 * Global application state: what the app remembers that is not a setting
 * (the switched-off tools, the installed plugins, the models shown). The
 * process's composition keeps it in the global database, whose change feed
 * reaches every process sharing it.
 */
export class AppState extends Context.Service<AppState, AppStateStore>()(
  '@texra-ai/worldline/AppState',
) {}

/** The row `catalog` holds under `row`'s key, which carries any app default;
 *  `row` itself when the catalog does not list it. */
function entryOf(catalog: SettingsCatalog, row: SettingRow): SettingRow {
  return catalog.byKey(row.key) ?? row;
}

/** The one decode of a stored value: `undefined` when absent. */
function decodeStored<A>(
  key: StateKey<A>,
  raw: unknown,
): Result.Result<A | undefined, StateValueInvalid> {
  if (raw === undefined) return Result.succeed(undefined);
  return Result.mapError(
    Schema.decodeUnknownResult(key.schema)(raw),
    (cause) =>
      new StateValueInvalid({
        message: `The stored value of "${key.key}" is unreadable: ${cause.message}`,
        cause,
      }),
  );
}

/** What a row reads as (its `invalidValue`, else its default, when invalid)
 *  and the warning to log first, so an invalid value leaves a trace. */
function readAs<A>(
  row: Pick<SettingRow<A>, 'schema' | 'invalidValue'>,
  stored: Result.Result<A | undefined, StateValueInvalid>,
): readonly [value: A, warning?: string] {
  const fallback = () => Schema.decodeUnknownSync(row.schema)(undefined);
  if (Result.isFailure(stored))
    return [
      row.invalidValue ?? fallback(),
      `Ignoring an invalid persisted value. ${stored.failure.message}`,
    ];
  return [stored.success === undefined ? fallback() : stored.success];
}

/**
 * A setting's value: the stored value when it validates against the row's
 * schema, else the row's default (after a warning when a present value fails
 * it). `ConfigProvider.get` says why it is synchronous and what it costs.
 */
function get<A>(config: ConfigProvider, row: SettingRow<A>): A {
  const entry = entryOf(config.catalog, row);
  const stored = decodeStored(entry, config.get<unknown>(entry.key));
  const [value, warning] = readAs(entry, stored);
  // Direct sink write: the read is synchronous, and it also serves the CLI's
  // startup rows, read before there is a runtime.
  if (warning !== undefined) writeLogLine(CHANNEL, warning);
  // cast: the catalog's row under this key has `row`'s schema, which parsed it.
  return value as A;
}

/** What a row reads as while its key is absent: the default its catalog
 *  gives it, `undefined` for a row that names none. */
function defaultOf<A>(catalog: SettingsCatalog, row: SettingRow<A>): A {
  // cast: the catalog's row under this key has `row`'s schema, which produced it.
  return (
    catalog.byKey(row.key) === undefined
      ? Schema.decodeUnknownSync(row.schema)(undefined)
      : catalog.defaultOf(row.key)
  ) as A;
}

/**
 * Write `value` (`undefined` deletes it) to `target`, else to the row's
 * `configTarget`, else to the provider's own default, the workspace. A
 * write that did not fail is announced to the process (`settingChanged`),
 * an interrupted one included, since it may have landed.
 */
const write = (
  config: ConfigProvider,
  row: SettingRow,
  value: unknown,
  target: ConfigTarget | undefined,
): Effect.Effect<void, ConfigWriteFailed, AppSignals> =>
  config
    .update(row.key, value, target ?? row.configTarget)
    .pipe(
      Effect.onExit((exit) =>
        Exit.isFailure(exit) && Cause.hasFails(exit.cause)
          ? Effect.void
          : emitAppSignal('settingChanged', { key: row.key }),
      ),
    );

/**
 * Validate and persist a setting.
 *
 * A value the row's schema rejects is a defect of the program, not a
 * `ConfigWriteFailed` the store reported: it is thrown. Callers pass a value
 * they already know is valid; user input is validated upstream (a settings-UI
 * write is decoded by the app before it reaches here).
 */
function set<A>(
  config: ConfigProvider,
  row: SettingRow<A>,
  value: A,
  target?: ConfigTarget,
): Effect.Effect<void, ConfigWriteFailed, AppSignals> {
  const entry = entryOf(config.catalog, row);
  // The store holds the row's encoded form.
  return Effect.suspend(() =>
    write(config, entry, Schema.encodeSync(entry.schema)(value), target),
  );
}

/**
 * Reset a setting to its default by **deleting** the stored key, so the
 * schema's decoding default reappears on the next read. Never writes the
 * literal default value.
 */
function reset(
  config: ConfigProvider,
  row: SettingRow,
  target?: ConfigTarget,
): Effect.Effect<void, ConfigWriteFailed, AppSignals> {
  return write(config, entryOf(config.catalog, row), undefined, target);
}

/** A state key, absent as `undefined`, for a reader with its own policy. */
function stored<A>(
  store: Pick<StateStore, 'get'>,
  key: StateKey<A>,
): Effect.Effect<A | undefined, StateReadFailed | StateValueInvalid> {
  return Effect.flatMap(store.get(key.key), (raw) =>
    Effect.fromResult(decodeStored(key, raw)),
  );
}

/** A state key read as a setting is: its default when absent, and after a
 *  warning when invalid. */
function state<A>(
  store: Pick<StateStore, 'get'>,
  key: StateKey<A>,
): Effect.Effect<A, StateReadFailed> {
  return Effect.flatMap(store.get(key.key), (raw) => {
    const [value, warning] = readAs(key, decodeStored(key, raw));
    const logged =
      warning === undefined ? Effect.void : Effect.logWarning(warning);
    return Effect.as(logged.pipe(withLogChannel(CHANNEL)), value);
  });
}

/** Write a state key's value; one its schema refuses is a defect. */
function setState<A>(
  store: Pick<StateStore, 'update'>,
  key: StateKey<A>,
  value: A,
): Effect.Effect<void, StateWriteFailed> {
  return Effect.suspend(() =>
    store.update(key.key, Schema.encodeSync(key.schema)(value)),
  );
}

/** `StateStore.modify` of one state key: `change` sees the value as
 *  {@link stored} reads it, and decides whether an unreadable one refuses
 *  the change or is written over. */
function modifyState<V, A, E>(
  store: Pick<StateStore, 'modify'>,
  key: StateKey<V>,
  change: (
    current: Result.Result<V | undefined, StateValueInvalid>,
  ) => Result.Result<readonly [A] | readonly [A, V], E>,
): Effect.Effect<A, E | StateWriteFailed> {
  return store.modify([key.key], (values) =>
    Result.map(change(decodeStored(key, values[key.key])), (result) =>
      result.length === 1
        ? result
        : ([
            result[0],
            { [key.key]: Schema.encodeSync(key.schema)(result[1]) },
          ] as const),
    ),
  );
}

/** A state key's value, or one `make` creates in one `modify` while it is
 *  absent (a concurrent creator's wins) or unreadable (with a warning). A
 *  present one skips the `modify`'s write transaction: a step that loads
 *  installed plugins reads the MCP key. */
function stateOrCreate<A>(
  store: Pick<StateStore, 'get' | 'modify'>,
  key: StateKey<A>,
  make: () => A,
): Effect.Effect<A, StateReadFailed | StateWriteFailed> {
  return stored(store, key).pipe(
    Effect.catchTag('StateValueInvalid', (invalid) =>
      Effect.as(
        Effect.logWarning(`${invalid.message} A new value replaces it.`),
        undefined,
      ),
    ),
    Effect.flatMap((current) =>
      current !== undefined
        ? Effect.succeed(current)
        : modifyState<A, A, never>(store, key, (now) => {
            const kept = Result.getOrUndefined(now);
            if (kept !== undefined) return Result.succeed([kept]);
            const created = make();
            return Result.succeed([created, created]);
          }),
    ),
  );
}

/** Every read and write of a setting; see the module comment. */
export const Settings = Object.freeze({
  get,
  defaultOf,
  set,
  reset,
  stored,
  state,
  setState,
  modifyState,
  stateOrCreate,
} as const);
