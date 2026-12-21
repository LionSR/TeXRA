// Default theme
import { onMounted } from 'vue';
import DefaultTheme from 'vitepress/theme';
import { loadLatestDesktopRelease } from '../downloads.js';

import './custom.css';
import './figures.css';

import AppShot from '../components/AppShot.vue';
import ContextFigure from '../components/ContextFigure.vue';
import LandingHero from '../components/LandingHero.vue';
import RunFigure from '../components/RunFigure.vue';

export default {
  ...DefaultTheme,
  // After hydration, so the first client render matches the built page.
  setup() {
    onMounted(loadLatestDesktopRelease);
  },
  enhanceApp({ app }) {
    app.component('AppShot', AppShot);
    app.component('ContextFigure', ContextFigure);
    app.component('LandingHero', LandingHero);
    app.component('RunFigure', RunFigure);
  },
};
