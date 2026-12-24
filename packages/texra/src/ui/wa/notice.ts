// The one notice every view shows for a failure, a warning or a hint that
// needs an answer: a callout with its tone's icon, the words, and the
// actions beside them, or under them where the row is too narrow. Its look
// is `noticeStyles` (styles/surfaceStyles.ts).

// Third-party imports
import '@awesome.me/webawesome/dist/components/callout/callout.js';
import { html, nothing, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';

// Local imports
import { statusGlyph, type StatusLook } from '@ui/copy/runStatus';
import { toneVariant } from './waVariant';
import { waIcon } from './webAwesomeIcons';

interface NoticeOptions extends StatusLook {
  readonly id?: string;
  /** Places the notice; its look is the same everywhere. */
  readonly className?: string;
  /** How a screen reader announces the notice when it appears. A hint that
   *  is part of its page gives none. */
  readonly role?: 'alert' | 'status';
  readonly body: string | TemplateResult;
  /** The buttons that answer it. */
  readonly actions?: unknown;
}

export function renderNotice(notice: NoticeOptions): TemplateResult {
  const { id, className, role, tone, body, actions } = notice;
  return html`<wa-callout
    id=${ifDefined(id)}
    class=${ifDefined(className)}
    variant=${toneVariant(tone)}
    role=${ifDefined(role)}
  >
    ${waIcon(statusGlyph(notice), { slot: 'icon' })}
    <div class="notice-row">
      <div class="notice-text">${body}</div>
      ${actions ? html`<div class="notice-actions">${actions}</div>` : nothing}
    </div>
  </wa-callout>`;
}
