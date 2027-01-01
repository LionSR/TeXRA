/**
 * The one renderer of a child run's delivery as the XML envelope its parent's
 * model reads, for every child path. A delivery travels typed
 * (`ChildRunDelivery`) and is rendered where it becomes that model's message. A
 * result and an error are the same envelope: an error is the one that carries
 * `message`.
 */

import type { ChildRunDelivery } from '@shared/schemas';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { formatWallTime } from '@utils/text/stringUtils';

/**
 * The `<family>-result` / `<family>-error` XML of a delivery: its id, its
 * attributes, then the facts present in a fixed order.
 */
export function formatDelivery(delivery: ChildRunDelivery): string {
  const tag = `${delivery.family}-${delivery.message === undefined ? 'result' : 'error'}`;
  const attrs = [
    { name: 'id', value: delivery.runId },
    ...(delivery.attributes ?? []),
  ]
    .map((attr) => `${attr.name}="${escapeAttr(attr.value)}"`)
    .join(' ');

  const { exit, output } = delivery;
  const body: string[] = [];
  if (exit !== undefined) {
    // A process that timed out or lost its exit status has no code.
    body.push(`<exit-code>${exit.code ?? 'none'}</exit-code>`);
    if (exit.timedOut) body.push('<timed-out>true</timed-out>');
  }
  if (delivery.wallTimeMs !== undefined) {
    body.push(`<wall-time>${formatWallTime(delivery.wallTimeMs)}</wall-time>`);
  }
  if (delivery.response !== undefined) {
    body.push(
      `<response>${escapeText(delivery.response || '(no response)')}</response>`,
    );
  }
  if (delivery.usage) {
    body.push(
      `<usage input="${delivery.usage.inputTokens}" output="${delivery.usage.outputTokens}" />`,
    );
  }
  if (delivery.summary !== undefined) {
    body.push(
      `<script-summary>${escapeText(JSON.stringify(delivery.summary))}</script-summary>`,
    );
  }
  if (delivery.lines) body.push(...delivery.lines);
  if (output !== undefined) {
    if (output.response) {
      body.push('<response>', escapeText(output.response), '</response>');
    }
    if (output.files.length > 0) {
      body.push(
        '<touched-files>',
        ...output.files.map((file) => `<file path="${escapeAttr(file)}" />`),
        '</touched-files>',
      );
    }
  }
  if (delivery.message !== undefined) {
    body.push(`<message>${escapeText(delivery.message)}</message>`);
  }

  return [`<${tag} ${attrs}>`, ...body, `</${tag}>`].join('\n');
}
