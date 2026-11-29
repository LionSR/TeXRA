// Third-party imports
import { html, type TemplateResult } from 'lit';

// Local imports - Web Awesome
import type { WaVariant } from '@ui/wa/waVariant';
import { renderBannerFrame } from './bannerFrame';
import { waIcon } from './webAwesomeIcons';

interface SettingsBannerOptions {
  readonly id: string;
  readonly title: string;
  readonly description: string | TemplateResult;
  readonly actions: TemplateResult;
  readonly className: string;
  readonly variant: WaVariant;
}

/**
 * Shared informational banner for Settings tabs.
 *
 * Callers provide content only. Web Awesome owns the callout surface, while
 * settingsBannerStyles owns its hierarchy, spacing, icon, and action row.
 */
export function renderSettingsBanner(
  options: SettingsBannerOptions,
): TemplateResult {
  return renderBannerFrame({
    id: options.id,
    variant: options.variant,
    appearance: 'outlined',
    size: 's',
    frameClassName: `settings-banner ${options.className}`,
    body: html`
      <div class="settings-banner-layout">
        <span class="settings-banner-icon icon-surface is-size-m">
          ${waIcon('circle-info')}
        </span>
        <div class="settings-banner-body">
          <div class="settings-banner-title">${options.title}</div>
          <div class="settings-banner-description">${options.description}</div>
        </div>
        <div class="settings-banner-actions">${options.actions}</div>
      </div>
    `,
  });
}
