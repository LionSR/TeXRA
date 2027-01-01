/**
 * What a background bash run delivers to the orchestrator: its exit and a
 * bounded excerpt of each output stream, or its failure.
 */

import { DELIVERY_ATTRIBUTE, DELIVERY_FAMILY } from '@shared/deliveryTags';

import type {
  ChildRunDelivery,
  ProcessOutputStream,
  ProcessExit,
} from '@shared/schemas';
import { escapeText } from '@shared/utils/xmlEscape';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { elidedNote, type headTail } from '@utils/text/excerpt';

/**
 * Max chars a background `bash` run records as `process.output` rows as they
 * arrive, both streams together. Past it the run writes a truncation notice; a
 * stream still records up to the delivery's head budget, and when the command
 * ends its held-back tail as a row marking the gap before it (`elided`).
 */
export const BASH_BACKGROUND_LOG_CAP_CHARS = 200_000;

/** Last N lines of output for the delivery preview. */
const OUTPUT_PREVIEW_LINES = 20;

/**
 * The lines of captured terminal output. A bare CR is a line break: progress
 * bars (curl, pip, docker) redraw with `\r` and no newline, and one would
 * otherwise read as a single enormous line. A trailing break ends the last line
 * rather than opening an empty one.
 */
export const outputLines = (text: string): string[] =>
  text.replace(/\r\n$|[\r\n]$/, '').split(/\r\n|\r|\n/);
/**
 * Each stream's excerpt: `tail` is the trailing window the preview is cut from;
 * `head` is shown beside it once a stream outgrows it, since a long build's
 * first fatal error tends to sit near the top of the log. The head may end
 * mid-line. The gap between the two is stated, so the excerpt is not mistaken
 * for the complete stream.
 */
export const BACKGROUND_OUTPUT = Object.freeze({ head: 1_000, tail: 12_000 });

/** The call a background command came from. */
export interface BackgroundBashCall {
  readonly command: string;
  readonly description?: string | null;
}

const callAttributes = ({ command, description }: BackgroundBashCall) => [
  { name: DELIVERY_ATTRIBUTE.command, value: command },
  ...(description
    ? [{ name: DELIVERY_ATTRIBUTE.description, value: description }]
    : []),
];

/** A completed background bash result's delivery. */
export function bashResultDelivery(
  runId: string,
  call: BackgroundBashCall,
  wallTimeMs: number,
  exit: ProcessExit,
  streams: Readonly<Record<ProcessOutputStream, ReturnType<typeof headTail>>>,
): ChildRunDelivery {
  const lines: string[] = [];
  const outputStreams = [
    ['output', 'stdout'],
    ['stderr', 'stderr'],
  ] as const;
  for (const [name, stream] of outputStreams) {
    const { head, tail, elided } = streams[stream].read();
    // A head only when the stream outgrew the tail window: the preview is then
    // cut from the tail alone. A shorter stream is previewed whole.
    const outgrown =
      elided > 0 || head.length + tail.length > BACKGROUND_OUTPUT.tail;
    if (outgrown) {
      if (head) lines.push(`<${name}-head>${escapeText(head)}</${name}-head>`);
      if (elided > 0) lines.push(elidedNote(elided, name));
    }
    const excerpt = outgrown ? tail : head + tail;
    const tailLines = outputLines(excerpt);
    const preview =
      tailLines.length <= OUTPUT_PREVIEW_LINES
        ? excerpt
        : tailLines.slice(-OUTPUT_PREVIEW_LINES).join('\n');
    if (preview) {
      lines.push(`<${name}-preview>${escapeText(preview)}</${name}-preview>`);
    }
  }
  return {
    family: DELIVERY_FAMILY.process,
    runId,
    attributes: callAttributes(call),
    exit,
    wallTimeMs,
    lines,
  };
}

/** A failed background bash run's delivery. */
export function bashErrorDelivery(
  runId: string,
  call: BackgroundBashCall,
  err: unknown,
): ChildRunDelivery {
  return {
    family: DELIVERY_FAMILY.process,
    runId,
    attributes: callAttributes(call),
    message: toErrorMessage(err),
  };
}
