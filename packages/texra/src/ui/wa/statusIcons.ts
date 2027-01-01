// Third-party imports
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/tag/tag.js';
import { css, html, type CSSResult, type TemplateResult } from 'lit';

// Local imports
import { credentialOriginLabel } from '@ui/copy/credentials';
import { statusGlyph, type RunTone, type StatusLook } from '@ui/copy/runStatus';
import type { ProviderKeyStatus } from '@texra/shared/settingsView/profileViewMessages';
import { toneStyles } from '@ui/styles/toneStyles';
import { waSpinner } from '@ui/wa/spinner';
import { toneVariant } from '@ui/wa/waVariant';
import { waIcon, iconGlyph } from '@ui/wa/webAwesomeIcons';

/**
 * A status's mark: a spinner while its tone is running, so work in progress
 * moves and a finished run does not, else its glyph. Decorative: the words
 * beside it, or its holder's label, say the status.
 */
export function statusMark(
  status: StatusLook,
  className?: string,
): TemplateResult {
  return status.tone === 'running'
    ? waSpinner(className)
    : iconGlyph(statusGlyph(status), { className });
}

/** `wa-tag` reads compact and inline; `wa-badge` reads as a filled pill. */
type StatusBadgeAppearance = 'badge' | 'tag';

interface StatusBadgeOptions {
  /** The tone of the status the badge states: it draws that tone's mark
   *  and takes its variant, so no caller names a glyph or a colour. A badge
   *  that states no status (a count, a source) gives none and is neutral. */
  readonly tone?: RunTone;
  /** Pre-rendered leading icon for a badge that states no status; a label
   *  that says it all takes none. */
  readonly icon?: TemplateResult;
  readonly label: string;
  readonly appearance?: StatusBadgeAppearance;
}

/**
 * Single source of truth for the small labelled status indicator, with or
 * without a leading icon, rendered as either a `wa-badge` (filled pill) or a
 * `wa-tag` (compact inline chip) so the settingsView and progressView
 * surfaces cannot drift on markup independently.
 */
export function renderStatusBadge({
  tone,
  icon = tone === undefined ? undefined : statusMark({ tone }),
  label,
  appearance = 'tag',
}: StatusBadgeOptions): TemplateResult {
  const content = icon === undefined ? label : html`${icon} ${label}`;
  const variant = toneVariant(tone ?? 'neutral');
  if (appearance === 'badge') {
    // prettier-ignore
    return html`<wa-badge variant=${variant} appearance="filled">${content}</wa-badge>`;
  }
  // prettier-ignore
  return html`<wa-tag variant=${variant} size="s">${content}</wa-tag>`;
}

/** The success tone's mark, titled `label`, for something that is `set`;
 *  else a tag reading `label`. */
export function renderSetStatusIcon(
  set: boolean,
  label: string,
): TemplateResult {
  // `label` exposes the check's meaning to assistive technology; `title`
  // alone is a hover-only tooltip on an otherwise aria-hidden icon.
  return set
    ? waIcon(statusGlyph({ tone: 'success' }), {
        className: 'status-mark tone-success',
        label,
        title: label,
      })
    : renderStatusBadge({ label });
}

/**
 * A status said in words: its tone's mark, then the words, both painted in
 * the tone's colour by {@link statusMarkStyles}. The caller names the tone
 * once, so a line's glyph and colour cannot disagree; the terminal's
 * `ToneLine` draws the same line.
 */
export function renderToneLine(
  tone: Exclude<RunTone, 'running'>,
  content: string | TemplateResult,
  className?: string,
): TemplateResult {
  // prettier-ignore
  return html`<span class=${`status-mark tone-${tone}${className ? ` ${className}` : ''}`}>${waIcon(statusGlyph({ tone }))} ${content}</span>`;
}

/** An element classed `status-mark tone-<tone>` paints its text and glyph
 *  in that tone's colour: the one colour a status shows in a settings row,
 *  a plugin card, the welcome page or a request card's warning line. */
export const statusMarkStyles: CSSResult = css`
  ${toneStyles}

  .status-mark {
    color: var(--tone-color);
  }
`;

/** A provider key's status: the API key list, which owns key actions, and
 *  the model list both show it. */
export const renderKeyStatusIcon = (
  status: ProviderKeyStatus['status'],
): TemplateResult =>
  renderSetStatusIcon(status === 'secret', credentialOriginLabel(status));
