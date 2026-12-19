// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Schema, type PlatformError } from 'effect';

// Local imports
import { meansAbsent } from '@texra-ai/worldline/node';
import type { SessionHistory } from '@texra-ai/worldline';
import {
  toErrorMessage,
  TraceMissingSchema,
  type RunId,
  type RunRecord,
} from '@texra-ai/worldline/schemas';
import { injectStandaloneTrace } from '@texra/shared/tracePage';

/** The run has nothing to export (`TraceMissingSchema` says why): the HTML
 *  trace and the Markdown export's records (`renderTranscript`) both fail
 *  with it, so a host words each status once for every format. */
export class TraceUnavailable extends Schema.TaggedError<TraceUnavailable>()(
  'TraceUnavailable',
  { status: TraceMissingSchema },
) {}

/**
 * A read of the run's stored records for an export failed: the trace, the
 * setup or the conversation. The session's record reads answer with a bare
 * `Error`, so this is the one tag that names the fact for every format;
 * `cause` is that value unchanged, so a caller classifies and words what the
 * read produced.
 */
export class TranscriptUnreadable extends Schema.TaggedError<TranscriptUnreadable>()(
  'TranscriptUnreadable',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/** The host's install has no usable trace-viewer bundle at `path`: none (a
 *  checkout where `packages/trace-viewer` was not built), or one without the
 *  module script the trace goes before. Each host names its rebuild. */
export class TraceViewerMissing extends Schema.TaggedError<TraceViewerMissing>()(
  'TraceViewerMissing',
  { path: Schema.String },
) {}

/**
 * A self-contained page and the fields that name it. The caller can write
 * the HTML without holding a second copy of the run as decoded rows.
 */
export const traceHtml = Effect.fn('traceHtml')(function* (
  session: SessionHistory,
  runId: RunId,
  resourcesPath: string,
): Effect.fn.Return<
  {
    readonly timestamp: number;
    readonly config: RunRecord;
    readonly html: string;
  },
  | TranscriptUnreadable
  | TraceUnavailable
  | TraceViewerMissing
  | PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const result = yield* session.records
    .readTrace(runId)
    .pipe(
      Effect.mapError(
        (cause) =>
          new TranscriptUnreadable({ message: toErrorMessage(cause), cause }),
      ),
    );
  if (result.status !== 'ok')
    return yield* new TraceUnavailable({ status: result.status });
  const first = result.trace.events.at(0);
  if (!first) return yield* new TraceUnavailable({ status: 'no_rows' });
  const templatePath = path.join(resourcesPath, 'traceViewer', 'index.html');
  const fs = yield* FileSystem.FileSystem;
  const template = yield* fs
    .readFileString(templatePath)
    .pipe(
      Effect.catchIf(meansAbsent, () =>
        Effect.fail(new TraceViewerMissing({ path: templatePath })),
      ),
    );
  const html = injectStandaloneTrace(template, result.trace);
  if (html === undefined)
    return yield* new TraceViewerMissing({ path: templatePath });
  return { html, timestamp: first.at, config: result.record };
});
