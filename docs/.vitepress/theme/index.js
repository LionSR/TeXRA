// Default theme
import { onMounted } from 'vue';
import DefaultTheme from 'vitepress/theme';
import { loadLatestDesktopRelease } from '../downloads.js';

// Web Awesome: load the default theme tokens FIRST (it wraps its tokens in
// `@layer wa-theme`, so any unlayered overrides in our own CSS below always
// win), then our overrides.
import '@awesome.me/webawesome/dist/styles/themes/default.css';
import './custom.css';
import './mockup.css';

import LandingHero from '../components/LandingHero.vue';
import TaskHero from '../components/TaskHero.vue';
import QuickStartHero from '../components/QuickStartHero.vue';
import FileSelectHero from '../components/FileSelectHero.vue';
import ApiKeysHero from '../components/ApiKeysHero.vue';

// Frameless mock-UI system: a focused panel primitive + consolidated building
// blocks, so a page can show ONE component without the full VS Code window.
// (MockupPanel is not registered here: every consumer is a
// sibling .vue component that imports them locally, none is used directly
// from markdown, so global registration would be dead weight.)
import MockCard from '../components/MockCard.vue';
import TermWindow from '../components/TermWindow.vue';
import StatusPill from '../components/StatusPill.vue';
import ToolCallPanel from '../components/ToolCallPanel.vue';
import FeatureCards from '../components/FeatureCards.vue';
import FlowSteps from '../components/FlowSteps.vue';

let waRegistered = false;

// Load the <wa-icon> custom element + register the texra icon library, plus the
// handful of Web Awesome components the mockups bridge to (wa-switch, wa-spinner)
// and the prose uses (wa-callout, wa-badge, wa-tag, wa-card). All client-only.
async function ensureWebAwesome() {
  if (typeof window === 'undefined') return;
  if (waRegistered) return;
  waRegistered = true;
  // Icons are the critical, most-used element — load + register them first so a
  // failure in any other component import can never break the icon library.
  await import('@awesome.me/webawesome/dist/components/icon/icon.js');
  const { registerTeXRAWebAwesomeIcons } = await import('./webAwesomeIcons.js');
  registerTeXRAWebAwesomeIcons();
  // The bridged mockup controls (wa-switch, wa-spinner) and prose components
  // (wa-callout, wa-badge, wa-tag, wa-card). Tolerant: one failure won't block
  // the others or the icons above.
  await Promise.allSettled([
    import('@awesome.me/webawesome/dist/components/switch/switch.js'),
    import('@awesome.me/webawesome/dist/components/spinner/spinner.js'),
    import('@awesome.me/webawesome/dist/components/callout/callout.js'),
    import('@awesome.me/webawesome/dist/components/badge/badge.js'),
    import('@awesome.me/webawesome/dist/components/tag/tag.js'),
    import('@awesome.me/webawesome/dist/components/card/card.js'),
  ]);
}

// Web Awesome reads dark mode from a `.wa-dark` ancestor; VitePress toggles
// `.dark` on <html>. Mirror one onto the other so wa-* components (in prose and
// the bridged ones in mockups) flip with the docs theme.
function syncWaColorScheme() {
  if (typeof window === 'undefined') return;
  const html = document.documentElement;
  const apply = () => {
    const dark = html.classList.contains('dark');
    html.classList.toggle('wa-dark', dark);
    html.classList.toggle('wa-light', !dark);
  };
  apply();
  new MutationObserver(apply).observe(html, {
    attributes: true,
    attributeFilter: ['class'],
  });
}

export default {
  ...DefaultTheme,
  // After hydration, so the first client render matches the built page.
  setup() {
    onMounted(loadLatestDesktopRelease);
  },
  enhanceApp({ app }) {
    // Note: `isCustomElement: tag => tag.startsWith('wa-')` is configured
    // at build time in `docs/.vitepress/config.js` under
    // `vite.vue.template.compilerOptions` so SSR also recognises wa-* tags.
    app.component('LandingHero', LandingHero);
    app.component('TaskHero', TaskHero);
    app.component('QuickStartHero', QuickStartHero);
    app.component('FileSelectHero', FileSelectHero);
    app.component('ApiKeysHero', ApiKeysHero);

    // Frameless mock-UI primitives (also usable directly in markdown).
    app.component('MockCard', MockCard);
    app.component('TermWindow', TermWindow);
    app.component('StatusPill', StatusPill);
    app.component('ToolCallPanel', ToolCallPanel);
    app.component('FeatureCards', FeatureCards);
    app.component('FlowSteps', FlowSteps);

    // Side-effects (client only): load WA components + register the texra icon
    // library, and keep the WA color scheme in sync with the docs theme.
    void ensureWebAwesome();
    syncWaColorScheme();
  },
};
