/** Effect diagnostics use the host's existing, secret-redacting log sink. */
// Third-party imports
import { Layer, Logger, type LogLevel, References } from 'effect';

// Local imports
import { logEntryOf, writeLogEntry } from '@logger/logSink';

/**
 * Route native log levels through the shared host sink. `formatStructured`
 * already carries level, timestamp, fiber, cause, annotations, and spans, so
 * the entry needs no adaptation and nothing is flattened into a message. The
 * host's minimum level is the only filter: nothing here
 * drops a level the runtime accepted.
 */
export const diagnosticLogger = Logger.make<unknown, void>((options) => {
  const entry = logEntryOf(options);
  if (entry) writeLogEntry(entry);
});

/**
 * Local diagnostics for a process runtime, at the emission threshold the
 * composition root chose. Nothing here reads a span, so tracing is off:
 * every `Effect.fn` call and SQL statement would otherwise record one. An
 * error's stack names the same functions without it.
 *
 * The threshold comes from facts that cannot change mid-process: the surface
 * kind (the extension's `LogOutputChannel` filters for itself, so it takes
 * `Trace`; the desktop's rotated log file takes `Debug`) or a CLI flag
 * (`--quiet` / `--verbose`). A live user setting must never be routed here:
 * the reference is fiberCached and read before any logger runs, so it would
 * freeze the setting for a whole session.
 */
export const effectDiagnosticsLayer = (
  minimumLogLevel: LogLevel.LogLevel,
): Layer.Layer<never> =>
  Layer.mergeAll(
    Logger.layer([diagnosticLogger]),
    Layer.succeed(References.MinimumLogLevel)(minimumLogLevel),
    Layer.succeed(References.TracerEnabled)(false),
  );
