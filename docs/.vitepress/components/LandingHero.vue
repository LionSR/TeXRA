<script setup>
import { ref } from 'vue';
import { withBase } from 'vitepress';
import { DESKTOP_RELEASE } from '../downloads.js';
import MockupFrame from './MockupFrame.vue';
import MockupSidebar from './MockupSidebar.vue';
import MockupResult from './MockupResult.vue';

// Which file the editor pane shows; shared with both mockup children so the
// sidebar's tool-use rows and the editor tabs stay in sync.
const view = ref('diff');
const installOpen = ref(false);
const copied = ref(false);

const CLI = 'npm install -g @texra-ai/cli';

// Editors all resolve to their respective marketplaces; Cursor, Windsurf and
// other VS Code forks install TeXRA from Open VSX.
const editors = [
  {
    name: 'VS Code',
    note: 'Marketplace',
    href: 'https://marketplace.visualstudio.com/items?itemName=texra-ai.texra',
  },
  {
    name: 'Cursor',
    note: 'Open VSX',
    href: 'https://open-vsx.org/extension/texra-ai/texra',
  },
  {
    name: 'Windsurf',
    note: 'Open VSX',
    href: 'https://open-vsx.org/extension/texra-ai/texra',
  },
  {
    name: 'Other editors',
    note: 'Open VSX',
    href: 'https://open-vsx.org/extension/texra-ai/texra',
  },
];

async function copyCli() {
  try {
    await navigator.clipboard.writeText(CLI);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1600);
  } catch {
    /* clipboard unavailable or write denied — leave label unchanged */
  }
}
</script>

<template>
  <div class="lh">
    <p class="lh-eyebrow">Open-source multi-agent AI for theorists</p>
    <h1 class="lh-headline">
      Derive it, check it,<br />
      do good work.
    </h1>
    <p class="lh-tagline">
      You tell one assistant what you need. It searches real databases, computes
      in Wolfram, proves in Lean&nbsp;4, splits large jobs across helper agents
      and programs, and hands back every change as a diff you approve. Open
      source under Apache&nbsp;2.0, as a desktop app, in VS&nbsp;Code and its
      forks, and in the terminal.
    </p>

    <div class="lh-actions" @keydown.esc="installOpen = false">
      <a
        class="lh-btn lh-btn-primary"
        :href="DESKTOP_RELEASE.macDmg.href"
        :download="DESKTOP_RELEASE.macDmg.filename"
      >
        <svg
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
        <span class="lh-btn-ext">.dmg</span>
      </a>
      <div class="lh-install">
        <button
          type="button"
          class="lh-btn lh-btn-alt lh-install-trigger"
          :aria-expanded="installOpen"
          @click="installOpen = !installOpen"
        >
          Add to your editor
          <span class="lh-caret" :class="{ open: installOpen }">▾</span>
        </button>
        <div v-show="installOpen" class="lh-menu" role="menu">
          <a
            v-for="e in editors"
            :key="e.name"
            class="lh-menu-item"
            role="menuitem"
            :href="e.href"
            target="_blank"
            rel="noopener"
            @click="installOpen = false"
          >
            <span class="lh-menu-name">{{ e.name }}</span>
            <span class="lh-menu-note">{{ e.note }}</span>
          </a>
        </div>
      </div>
      <a class="lh-btn lh-btn-alt" :href="withBase('/guide/quick-start')"
        >Quick start</a
      >
    </div>

    <div class="lh-download-meta">
      <span class="lh-download-spec">
        v{{ DESKTOP_RELEASE.version }} · {{ DESKTOP_RELEASE.macDmg.note }} ({{
          DESKTOP_RELEASE.macDmg.size
        }})
      </span>
      <span class="lh-download-links">
        <a
          :href="DESKTOP_RELEASE.linuxAppImage.href"
          :download="DESKTOP_RELEASE.linuxAppImage.filename"
          >{{ DESKTOP_RELEASE.linuxAppImage.label }}</a
        >
        <span aria-hidden="true">·</span>
        <a
          :href="DESKTOP_RELEASE.linuxDeb.href"
          :download="DESKTOP_RELEASE.linuxDeb.filename"
          >{{ DESKTOP_RELEASE.linuxDeb.label }}</a
        >
        <span aria-hidden="true">·</span>
        <a
          :href="DESKTOP_RELEASE.macZip.href"
          :download="DESKTOP_RELEASE.macZip.filename"
          >{{ DESKTOP_RELEASE.macZip.label }}</a
        >
        <span aria-hidden="true">·</span>
        <a :href="withBase('/guide/desktop')">All downloads</a>
      </span>
    </div>

    <!-- CLI install, kept prominent -->
    <div class="lh-cli">
      <span class="lh-cli-label">or run it anywhere from your terminal</span>
      <div class="lh-cli-pill">
        <code><span class="lh-cli-dollar">$</span> {{ CLI }}</code>
        <button type="button" class="lh-copy" @click="copyCli">
          {{ copied ? 'copied' : 'copy' }}
        </button>
      </div>
    </div>

    <div
      v-show="installOpen"
      class="lh-backdrop"
      @click="installOpen = false"
    ></div>

    <!-- Product slice: a real TeXRA run, not a marketing illustration -->
    <MockupFrame
      title="spectral-gap — texra-paper"
      aria-label="TeXRA running a delegated research task in VS Code"
    >
      <!-- Left: TeXRA sidebar (Progress tab). Right: the resulting files. -->
      <MockupSidebar v-model:view="view" />
      <MockupResult v-model:view="view" />
    </MockupFrame>
  </div>
</template>

<style scoped>
.lh {
  max-width: 1080px;
  margin: 0 auto;
  padding: 3.5rem 1.5rem 0;
  text-align: center;
  position: relative;
}
.lh-eyebrow {
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--vp-c-brand-1);
  margin: 0 0 1rem;
}
.lh-headline {
  font-size: clamp(2.1rem, 5.4vw, 3.6rem);
  line-height: 1.07;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--vp-c-text-1);
  margin: 0 auto 1.25rem;
  border: none;
}
.lh-tagline {
  max-width: 640px;
  margin: 0 auto 1.75rem;
  font-size: 1.05rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

/* ---- Actions: Get started + editor dropdown ---- */
.lh-actions {
  display: flex;
  gap: 0.75rem;
  justify-content: center;
  flex-wrap: wrap;
  margin-bottom: 1rem;
  position: relative;
  z-index: 30;
}
.lh-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.7rem 1.5rem;
  border-radius: 9px;
  font-size: 0.95rem;
  font-weight: 600;
  text-decoration: none !important;
  cursor: pointer;
  font-family: inherit;
  transition-property: background-color, border-color, scale;
  transition-duration: var(--tx-dur-fast), var(--tx-dur-fast), var(--tx-dur);
  transition-timing-function: var(--tx-ease);
}
.lh-btn:hover {
  text-decoration: none !important;
}
.lh-btn:active {
  scale: var(--tx-press-scale);
}
.lh-btn-primary {
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white) !important;
  border: 1px solid var(--vp-c-brand-1);
}
:global(.dark) .lh-btn-primary {
  color: #16101a !important;
}
.lh-btn-primary:hover {
  background: var(--vp-c-brand-2);
}
.lh-btn:focus-visible,
.lh-copy:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.lh-btn-ext {
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  font-weight: 600;
  opacity: 0.85;
}
.lh-download-meta {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.3rem;
  margin-bottom: 1.25rem;
  font-size: 0.82rem;
  color: var(--vp-c-text-3);
}
.lh-download-spec {
  color: var(--vp-c-text-2);
}
.lh-download-links {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.lh-download-links a {
  color: var(--vp-c-text-2);
  text-decoration: none;
  border-bottom: 1px solid transparent;
  transition:
    color var(--tx-dur-fast) var(--tx-ease),
    border-color var(--tx-dur-fast) var(--tx-ease);
}
.lh-download-links a:hover {
  color: var(--vp-c-brand-1);
  border-bottom-color: var(--vp-c-brand-1);
}
.lh-btn-alt {
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1) !important;
  border: 1px solid var(--vp-c-divider);
}
.lh-btn-alt:hover {
  border-color: var(--vp-c-brand-1);
}
.lh-install {
  position: relative;
}
.lh-caret {
  font-size: 0.7rem;
  transition-property: transform;
  transition-duration: var(--tx-dur);
  transition-timing-function: var(--tx-ease);
}
.lh-caret.open {
  transform: rotate(180deg);
}
.lh-menu {
  position: absolute;
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  min-width: 230px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  /* Concentric: 6px items + 6px padding = 12px. */
  border-radius: 12px;
  box-shadow: var(--vp-shadow-3);
  padding: 6px;
  z-index: 40;
}
.lh-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.55rem 0.7rem;
  border-radius: 6px;
  text-decoration: none !important;
  color: var(--vp-c-text-1) !important;
  transition-property: background-color;
  transition-duration: var(--tx-dur-fast);
  transition-timing-function: var(--tx-ease);
}
.lh-menu-item:hover {
  background: var(--vp-c-brand-soft);
}
.lh-menu-name {
  font-weight: 600;
  font-size: 0.9rem;
}
.lh-menu-note {
  font-size: 0.74rem;
  color: var(--vp-c-text-3);
  font-family: var(--vp-font-family-mono);
}
.lh-backdrop {
  position: fixed;
  inset: 0;
  z-index: 20;
}

/* ---- CLI pill ---- */
.lh-cli {
  margin-bottom: 3rem;
}
.lh-cli-label {
  display: block;
  font-size: 0.8rem;
  color: var(--vp-c-text-3);
  margin-bottom: 0.5rem;
}
.lh-cli-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.75rem;
  background: var(--vp-c-bg-alt);
  border: 1px solid var(--vp-c-divider);
  border-radius: 9px;
  padding: 0.5rem 0.5rem 0.5rem 0.9rem;
  max-width: 100%;
}
.lh-cli-pill code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.9rem;
  color: var(--vp-c-text-1);
  white-space: nowrap;
  overflow-x: auto;
  background: none;
  padding: 0;
}
.lh-cli-dollar {
  color: var(--vp-c-brand-1);
  margin-right: 0.35rem;
  user-select: none;
}
.lh-copy {
  flex-shrink: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  /* Concentric inside the 9px pill with 0.5rem (8px) padding: 9 - 8 -> 1px
     would vanish, so keep a readable 4px and let the pill own the curve. */
  border-radius: 4px;
  padding: 0.3rem 0.7rem;
  cursor: pointer;
  transition-property: color, border-color, scale;
  transition-duration: var(--tx-dur-fast), var(--tx-dur-fast), var(--tx-dur);
  transition-timing-function: var(--tx-ease);
}
.lh-copy:active {
  scale: var(--tx-press-scale);
}
.lh-copy:hover {
  color: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
}

@media (max-width: 760px) {
  .lh {
    padding-top: 2.5rem;
  }
}
</style>
