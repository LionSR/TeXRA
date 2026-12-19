// Third-party imports
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tag/tag.js';
import { css, html, type CSSResult, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';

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
  readonly className?: string;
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
  className,
}: StatusBadgeOptions): TemplateResult {
  const content = icon === undefined ? label : html`${icon} ${label}`;
  const variant = toneVariant(tone ?? 'neutral');
  if (appearance === 'badge') {
    // prettier-ignore
    return html`<wa-badge variant=${variant} appearance="filled" class=${ifDefined(className)}>${content}</wa-badge>`;
  }
  // prettier-ignore
  return html`<wa-tag variant=${variant} size="s" class=${ifDefined(className)}>${content}</wa-tag>`;
}

interface SetStatusIconOptions<Status extends string, Success extends Status> {
  readonly status: Status;
  /** The status the green check stands for. */
  readonly success: Success;
  /** A tag's label for every other status: total, so a new status is a
   *  compile error here instead of a check. */
  readonly fallbacks: Readonly<Record<Exclude<Status, Success>, string>>;
  /** Tooltip text for the success mark rendered for `success`. */
  readonly title: string;
}

/**
 * Render the success tone's mark for the `success` status, or a labeled
 * wa-tag using the status's fallback otherwise.
 */
export function renderSetStatusIcon<
  Status extends string,
  Success extends Status,
>({
  status,
  success,
  fallbacks,
  title,
}: SetStatusIconOptions<Status, Success>): TemplateResult {
  if (status === success) {
    // `label` exposes the check's meaning to assistive technology; `title`
    // alone is a hover-only tooltip on an otherwise aria-hidden icon.
    return waIcon(statusGlyph({ tone: 'success' }), {
      className: 'status-mark tone-success',
      label: title,
      title,
    });
  }
  // cast: a status other than `success` is a key of the total table.
  const label = fallbacks[status as Exclude<Status, Success>];
  return renderStatusBadge({ label });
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

/**
 * Provider API-key status icon. The API Configuration list owns key actions;
 * the model list mirrors the status read-only — one config so the two
 * surfaces cannot drift.
 */
export function renderKeyStatusIcon(
  status: ProviderKeyStatus['status'],
): TemplateResult {
  return renderSetStatusIcon({
    status,
    success: 'secret',
    title: credentialOriginLabel('secret'),
    fallbacks: {
      env: credentialOriginLabel('env'),
      none: credentialOriginLabel('none'),
    },
  });
}
