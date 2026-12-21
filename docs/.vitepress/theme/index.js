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
import './figures.css';

import CollectiveFigure from '../components/CollectiveFigure.vue';
import ContextFigure from '../components/ContextFigure.vue';
import LandingHero from '../components/LandingHero.vue';
import RunFigure from '../components/RunFigure.vue';
import TaskHero from '../components/TaskHero.vue';

let waRegistered = false;

// Load the <wa-icon> custom element and register the texra icon library.
async function ensureWebAwesome() {
  if (typeof window === 'undefined') return;
  if (waRegistered) return;
  waRegistered = true;
  await import('@awesome.me/webawesome/dist/components/icon/icon.js');
  const { registerTeXRAWebAwesomeIcons } = await import('./webAwesomeIcons.js');
  registerTeXRAWebAwesomeIcons();
}

// Web Awesome reads dark mode from a `.wa-dark` ancestor; VitePress toggles
// `.dark` on <html>. Mirror one onto the other so wa-* components (in prose and
// the previews) flip with the docs theme.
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
    app.component('CollectiveFigure', CollectiveFigure);
    app.component('ContextFigure', ContextFigure);
    app.component('LandingHero', LandingHero);
    app.component('RunFigure', RunFigure);
    app.component('TaskHero', TaskHero);

    // Side-effects (client only): load WA components + register the texra icon
    // library, and keep the WA color scheme in sync with the docs theme.
    void ensureWebAwesome();
    syncWaColorScheme();
  },
};
