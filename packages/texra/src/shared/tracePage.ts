// Local imports - trace format
import type { TraceDocument } from '@texra-ai/worldline/schemas';

/** The exported page's inert JSON document. */
export const TRACE_DATA_ID = 'texra-trace';

/** Insert the document before the viewer's module, or return `undefined`
 *  if the installed page lacks its entry script. */
export function injectStandaloneTrace(
  template: string,
  trace: TraceDocument,
): string | undefined {
  const index = template.indexOf('<script type="module"');
  if (index === -1) return undefined;
  // HTML recognizes </script> even inside a JSON string. Escape every
  // opening angle bracket so arbitrary text stays inside the data block.
  const json = JSON.stringify(trace).replaceAll(/</g, '\\u003c');
  const data = `<script type="application/json" id="${TRACE_DATA_ID}">${json}</script>\n    `;
  return template.slice(0, index) + data + template.slice(index);
}
