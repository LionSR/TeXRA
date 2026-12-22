/**
 * The host diagnostic port: one structured entry in, one host surface out.
 *
 * Hosts install a sink here (VS Code output channels, the desktop log file,
 * the CLI's console). Producers write the same entry through it: `Effect.log*`
 * via the logger layer (`effectDiagnosticsLayer`), and a few synchronous
 * publication points (the trace emitter, pre-runtime and shutdown paths) that
 * call `writeLogEntry` directly. No producer decides presentation: severity, timestamp,
 * identity, and payload stay separate fields the whole way, and the write
 * path below renders every annotation that is not already a string (the
 * `data` payload, an `{ error }` a producer attached) once, before
 * redaction, then bounds the redacted value, so a host renders its entries
 * with its own facilities instead of parsing them back out of a line of text.
 *
 * Entries are secret-redacted here, once, before any host sees them. A host
 * may opt out only for a local operator terminal whose output is neither
 * persisted nor exported.
 */
// Third-party imports
import { Logger, Record, type LogLevel } from 'effect';

// Local imports
import { formatLogData } from '@logger/formatLogData';
import {
  redactDisplayFields,
  redactDisplayValue,
  redactSecrets,
} from '@logger/redaction';

/**
 * One diagnostic record, shaped by Effect's own structured formatter rather
 * than by a type of ours: `Logger.formatStructured` already carries level,
 * fiber, timestamp, message, cause, annotations, and spans. Its `level` is
 * typed `string`; here it is the call's severity, upper-cased, as the
 * formatter writes it, so a sink's switch over it is exhaustive.
 */
export type LogEntry = Omit<
  ReturnType<typeof Logger.formatStructured.log>,
  'level'
> & { readonly level: Uppercase<LogLevel.Severity> };

const ENTRY_LEVEL = {
  Fatal: 'FATAL',
  Error: 'ERROR',
  Warn: 'WARN',
  Info: 'INFO',
  Debug: 'DEBUG',
  Trace: 'TRACE',
} as const satisfies { [S in LogLevel.Severity]: Uppercase<S> };

/**
 * The Effect severity an entry's level came from: the inverse of the
 * uppercasing {@link logEntryOf} applied, derived from the one table above so
 * a sink that filters by severity (the CLI's `minimumLogLevel`) shares it
 * rather than keeping a second table that must agree.
 */
const ENTRY_SEVERITY = Object.fromEntries(
  Object.entries(ENTRY_LEVEL).map(([severity, level]) => [level, severity]),
) as { readonly [L in LogEntry['level']]: LogLevel.Severity };

/** The {@link LogLevel.Severity} an entry was logged at, from its level. */
export function logEntrySeverity(level: LogEntry['level']): LogLevel.Severity {
  return ENTRY_SEVERITY[level];
}

/**
 * The entry Effect's structured formatter makes of one log call, or
 * `undefined` for the `All` and `None` levels, which mark a minimum and
 * name no call (`Effect.logWithLevel` takes a severity).
 */
export function logEntryOf(
  options: Logger.Options<unknown>,
): LogEntry | undefined {
  const { logLevel } = options;
  if (logLevel === 'All' || logLevel === 'None') return undefined;
  return {
    ...Logger.formatStructured.log(options),
    level: ENTRY_LEVEL[logLevel],
  };
}

/** Annotation naming the logical channel an entry belongs to. */
export const LOG_CHANNEL = 'channel';

/** The rendered annotation bound: one bound, at the one owner of rendering,
 * so an always-attached payload cannot flood a host surface. */
const MAX_ANNOTATION_LENGTH = 2_000;

/** Where a host's log entries go (`setLogSink`): one entry at a time, and
 *  an optional release when another sink replaces it. */
export interface LogSink {
  write(entry: LogEntry): void;
  dispose?(): void;
}

/**
 * Which channel an entry belongs to, or `undefined` when it names none. An
 * `Effect.log*` carries one only through `Effect.annotateLogs`; a tracer span
 * opened by `Effect.withSpan` does not supply it, because the entry's `spans`
 * field reads `CurrentLogSpans` (`Effect.withLogSpan`), a separate mechanism.
 * An unattributed entry lands on the host's shared surface, which is the right
 * home for it.
 */
export function entryChannel(
  entry: Pick<LogEntry, 'annotations'>,
): string | undefined {
  const channel = entry.annotations[LOG_CHANNEL];
  return typeof channel === 'string' ? channel : undefined;
}

/**
 * Render an entry's message for a host that wants one line of text. Effect
 * hands `message` through as a single value or an array of them, so both
 * shapes fold here rather than at each host.
 */
export function entryMessage(entry: Pick<LogEntry, 'message'>): string {
  const parts: readonly unknown[] = Array.isArray(entry.message)
    ? entry.message
    : [entry.message];
  return parts
    .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
    .join(' ');
}

/** An entry as one line of text, `[channel] message`, for a host that
 *  prints its entries as lines. */
export function entryLine(
  entry: Pick<LogEntry, 'message' | 'annotations'>,
): string {
  const channel = entryChannel(entry);
  return `${channel === undefined ? '' : `[${channel}] `}${entryMessage(entry)}`;
}

/** What an entry carries beyond its line, one string each: its cause, then
 *  its annotations other than the channel as one JSON object. */
export function entryDetail(
  entry: Pick<LogEntry, 'annotations'> & Partial<Pick<LogEntry, 'cause'>>,
): string[] {
  const extra = Record.remove(entry.annotations, LOG_CHANNEL);
  return [
    ...(entry.cause === undefined || entry.cause === '' ? [] : [entry.cause]),
    ...(Record.isEmptyRecord(extra) ? [] : [JSON.stringify(extra)]),
  ];
}

function redactEntry(entry: LogEntry): LogEntry {
  return {
    ...entry,
    message: redactDisplayValue(entry.message),
    cause: entry.cause === undefined ? undefined : redactSecrets(entry.cause),
    annotations: redactDisplayFields(entry.annotations),
  };
}

/**
 * Render every annotation before redaction, once, on the write path: the
 * order is load-bearing, because `redactDisplayValue` walks objects
 * recursively while `formatLogData` renders a cycle as `"[Circular]"`, so
 * the string the redactor sees is both finite and secret-redactable. A
 * producer that attached `null`/`undefined` (the raw combinator skips
 * nothing) leaves the annotation here rather than rendering "null"; a
 * present value is left complete for the redactor to inspect. A sink
 * therefore reads string annotations only.
 */
function renderAnnotations(entry: LogEntry): LogEntry {
  const annotations: Record<string, string> = {};
  for (const [key, value] of Object.entries(entry.annotations)) {
    if (value == null) continue;
    annotations[key] = typeof value === 'string' ? value : formatLogData(value);
  }
  return { ...entry, annotations };
}

/** Bound the already-redacted annotations so truncation cannot split a
 * secret field before the redactor has seen its closing quote. */
function truncateAnnotations(entry: LogEntry): LogEntry {
  return {
    ...entry,
    annotations: Record.map(entry.annotations, (value) =>
      typeof value === 'string' && value.length > MAX_ANNOTATION_LENGTH
        ? `${value.slice(0, MAX_ANNOTATION_LENGTH)}… [truncated]`
        : value,
    ),
  };
}

/**
 * The console as a sink: the fallback for entries written before a host
 * installs its own. Severity picks the console method, so even this path
 * keeps the level a reader can act on.
 */
const consoleLogSink: LogSink = {
  write(entry) {
    const line = entryLine(entry);
    switch (entry.level) {
      case 'FATAL':
      case 'ERROR':
        console.error(line);
        break;
      case 'WARN':
        console.warn(line);
        break;
      case 'DEBUG':
      case 'TRACE':
        console.debug(line);
        break;
      case 'INFO':
        console.info(line);
    }
  },
};

let sink: LogSink = consoleLogSink;
let sinkTrusted = false;

/**
 * Install the host sink, disposing whatever it replaces. Entries are redacted
 * unless the host identifies a local operator terminal as trusted. Passing
 * `null` restores the console fallback.
 */
export function setLogSink(
  next: LogSink | null,
  options: { readonly trusted?: boolean } = {},
): void {
  if (sink !== consoleLogSink) sink.dispose?.();
  sink = next ?? consoleLogSink;
  sinkTrusted = options.trusted === true;
}

/** Write one entry to the installed sink. */
export function writeLogEntry(entry: LogEntry): void {
  const rendered = renderAnnotations(entry);
  sink.write(
    truncateAnnotations(sinkTrusted ? rendered : redactEntry(rendered)),
  );
}

/**
 * One `WARN` channel line, for the few synchronous publication points with no
 * fiber to run `Effect.log*` on (the trace emitter, pre-runtime and shutdown
 * paths). The entry has the shape the logger layer writes.
 */
export function writeLogLine(channel: string, message: string): void {
  writeLogEntry({
    level: 'WARN',
    fiberId: '',
    timestamp: new Date().toISOString(),
    message,
    cause: undefined,
    annotations: { [LOG_CHANNEL]: channel },
    spans: {},
  });
}
