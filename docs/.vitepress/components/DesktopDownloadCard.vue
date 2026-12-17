<script setup>
import { DESKTOP_RELEASE } from '../downloads.js';

const secondaryDownloads = [
  DESKTOP_RELEASE.macZip,
  DESKTOP_RELEASE.linuxAppImage,
  DESKTOP_RELEASE.linuxDeb,
];
</script>

<template>
  <div class="ddc" aria-label="Download TeXRA Desktop">
    <div class="ddc-top">
      <div class="ddc-copy">
        <div class="ddc-title-row">
          <span class="ddc-title">TeXRA Desktop</span>
          <span class="ddc-version">{{
            DESKTOP_RELEASE.version === 'latest'
              ? 'latest'
              : `v${DESKTOP_RELEASE.version}`
          }}</span>
        </div>
        <p class="ddc-meta">
          {{ DESKTOP_RELEASE.macDmg.note
          }}<template v-if="DESKTOP_RELEASE.macDmg.size">
            · {{ DESKTOP_RELEASE.macDmg.size }}</template
          >
        </p>
      </div>
      <a class="ddc-primary" :href="DESKTOP_RELEASE.macDmg.href">
        <svg
          class="ddc-icon"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span>{{ DESKTOP_RELEASE.macDmg.label }}</span>
        <span class="ddc-ext">.dmg</span>
      </a>
    </div>

    <div class="ddc-alt">
      <a
        v-for="item in secondaryDownloads"
        :key="item.href"
        class="ddc-pill"
        :href="item.href"
      >
        <span class="ddc-pill-name">{{ item.label }}</span>
        <span class="ddc-pill-size">{{ item.size }}</span>
      </a>
      <a
        class="ddc-pill ddc-pill-notes"
        :href="DESKTOP_RELEASE.releasePageUrl"
        target="_blank"
        rel="noopener"
      >
        Release notes ↗
      </a>
    </div>

    <p class="ddc-foot">
      On macOS, open the <code>.dmg</code> and drag <strong>TeXRA</strong> into
      <strong>Applications</strong>. Signed Windows installers are coming soon.
    </p>
  </div>
</template>

<style scoped>
.ddc {
  margin: 1.25rem 0 1.5rem;
  padding: 1.25rem 1.35rem;
  border-radius: 12px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.ddc-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}
.ddc-title-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.ddc-title {
  font-size: 1.05rem;
  font-weight: 700;
  color: var(--vp-c-text-1);
}
.ddc-version {
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  font-weight: 600;
  padding: 0.12rem 0.5rem;
  border-radius: 999px;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
.ddc-meta {
  margin: 0.3rem 0 0 !important;
  font-size: 0.86rem;
  color: var(--vp-c-text-2);
}
.ddc-primary {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.7rem 1.25rem;
  border-radius: 9px;
  background: var(--vp-c-brand-1);
  color: var(--tx-on-brand) !important;
  font-size: 0.94rem;
  font-weight: 600;
  text-decoration: none !important;
  white-space: nowrap;
  transition-property: background-color, scale;
  transition-duration: var(--tx-dur-fast), var(--tx-dur);
  transition-timing-function: var(--tx-ease);
}
.ddc-primary:hover {
  background: var(--vp-c-brand-2);
}
.ddc-primary:active {
  scale: var(--tx-press-scale);
}
.ddc-primary:focus-visible,
.ddc-pill:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.ddc-ext {
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  font-weight: 600;
  opacity: 0.85;
}
.ddc-alt {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 1rem;
  padding-top: 0.9rem;
  border-top: 1px solid var(--vp-c-divider);
}
.ddc-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.38rem 0.7rem;
  border-radius: 7px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1) !important;
  font-size: 0.84rem;
  font-weight: 500;
  text-decoration: none !important;
  transition-property: border-color, color;
  transition-duration: var(--tx-dur-fast);
  transition-timing-function: var(--tx-ease);
}
.ddc-pill:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1) !important;
}
.ddc-pill-size {
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  color: var(--vp-c-text-3);
}
.ddc-pill-notes {
  color: var(--vp-c-text-2) !important;
}
.ddc-foot {
  margin: 0.85rem 0 0 !important;
  font-size: 0.84rem;
  color: var(--vp-c-text-2);
}
</style>
