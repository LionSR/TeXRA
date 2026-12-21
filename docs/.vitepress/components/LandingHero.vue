<script setup>
import { withBase } from 'vitepress';
import { DESKTOP_RELEASE } from '../downloads.js';
import SocietyField from './SocietyField.vue';
import TaskHero from './TaskHero.vue';
</script>

<template>
  <div class="lh">
    <SocietyField />
    <div class="lh-text">
      <h1 class="lh-headline">
        Open a new research direction with many models.
      </h1>
      <p class="lh-tagline">
        Recursive collective intelligence for research. A society of models
        works together on a problem too hard for any one of them, or on a whole
        new direction.
      </p>

      <div class="lh-actions">
        <a class="lh-btn lh-btn-primary" :href="DESKTOP_RELEASE.macDmg.href">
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
      </div>
      <p class="lh-more">
        or use it in <a :href="withBase('/guide/vscode')">VS Code</a>, the
        <a :href="withBase('/guide/texra-cli')">terminal</a>, or on
        <a :href="withBase('/guide/desktop')">Linux</a>
      </p>
    </div>
    <p class="lh-caption">
      An illustration: ten thousand agents around the Yang–Mills mass gap, one
      light each.
    </p>
  </div>
  <div class="lh-app"><TaskHero /></div>
</template>

<style scoped>
.lh {
  position: relative;
  width: 100vw;
  height: min(60rem, 118vh);
  margin-left: calc(50% - 50vw);
  min-height: 46rem;
  overflow: hidden;
  padding: 4rem 1.5rem 0;
  text-align: center;
  background: var(--sky);

  --sky: #faf8fc;
  --new: #b0186a;
}
.dark .lh {
  --sky: #0b0810;
  --new: #ffc4e0;
}
.lh-text {
  position: relative;
}
.lh-caption {
  position: absolute;
  right: 1.5rem;
  bottom: 1.25rem;
  left: 1.5rem;
  margin: 0;
  font-size: 0.8rem;
  color: var(--vp-c-text-2);
}
.lh-app {
  max-width: 1080px;
  margin: 0 auto;
  padding: 4rem 1.5rem 0;
}
.lh-headline {
  font-size: clamp(2.1rem, 5.4vw, 3.6rem);
  line-height: 1.07;
  font-weight: 700;
  text-wrap: balance;
  letter-spacing: -0.02em;
  color: var(--vp-c-text-1);
  max-width: 13em;
  margin: 0 auto 1.25rem;
  border: none;
}
.lh-tagline {
  text-wrap: balance;
  max-width: 640px;
  margin: 0 auto 1.75rem;
  font-size: 1.05rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

/* ---- Actions: download ---- */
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
  color: var(--tx-on-brand) !important;
  border: 1px solid var(--vp-c-brand-1);
}
.lh-btn-primary:hover {
  background: var(--vp-c-brand-2);
}
.lh-btn:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.lh-btn-ext {
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  font-weight: 600;
  opacity: 0.85;
}
.lh-more {
  margin: 0 0 3rem;
  font-size: 0.9rem;
  color: var(--vp-c-text-2);
}
.lh-more a {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.lh-more a:hover {
  color: var(--vp-c-brand-1);
}

@media (max-width: 760px) {
  .lh {
    padding-top: 2.5rem;
  }
}
</style>
