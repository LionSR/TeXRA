/** Web-search log-entry formatter: the query label is the whole row. */

import { html, type TemplateResult } from 'lit';

import { rowHeadline, type WebSearchRow } from '@texra-ai/worldline/transcript';
import { buildToolUseDetails } from './toolCard';

export function formatWebSearchTemplate(row: WebSearchRow): TemplateResult {
  return buildToolUseDetails({
    iconName: 'globe',
    running: false,
    label: rowHeadline(row),
    isError: false,
    content: html``,
  });
}
