<script setup>
// The SDK page's first screen: what it is, how to install it, and a whole
// program beside what it prints.
import { withBase } from 'vitepress';
import { usePlay } from '../play.js';
import InstallLine from './InstallLine.vue';
import MakerLogos from './MakerLogos.vue';
import RunFigure from './RunFigure.vue';
import SocietyField from './SocietyField.vue';

const ANSWER =
  'No. It first fails at n = 40, where it is 1681 = 41 × 41.'.split(' ');
const { element, step } = usePlay([1400, ...ANSWER.map(() => 90), 500]);
</script>

<template>
  <div class="sdk">
    <SocietyField backdrop :zoom="1.25" :x="0" :y="-0.12" />
    <div class="text">
      <h1>Write long agent work as a program.</h1>
      <p>
        Worldline is a TypeScript library built on Effect. Every step is saved,
        so a run continues after a crash, and you can fork it to try another
        route.
      </p>
      <InstallLine command="npm install @texra-ai/worldline effect" />
      <p class="more">
        Free and open source.
        <a :href="withBase('/api/')">Read the docs</a> or the
        <a href="https://github.com/LionSR/TeXRA/tree/main/packages/harness"
          >source</a
        >
      </p>
    </div>
    <div ref="element" class="demo">
      <div class="pane code">
        <div class="bar">You write <b>start.ts</b></div>
        <slot />
      </div>
      <div class="pane code out">
        <div class="bar">The agent writes a script</div>
        <slot name="script" />
        <div class="bar result">You get</div>
        <pre><span class="dim">$</span> node start.ts
<span>{{ ANSWER.slice(0, Math.max(0, step - 1)).join(' ') }}</span><i v-if="step <= ANSWER.length" />
<span v-if="step > ANSWER.length + 1" class="ok">completed</span></pre>
        <div class="bar result">Every step is saved</div>
        <div class="saved"><RunFigure /></div>
      </div>
    </div>
    <MakerLogos row />
  </div>
</template>

<style scoped>
.sdk {
  position: relative;
  width: 100vw;
  padding: 5rem 1.5rem 2rem;
  margin-left: calc(50% - 50vw);
  overflow: hidden;
  background: var(--sky);

  --sky: var(--vp-c-bg);
}
.text {
  position: relative;
  text-align: center;
}
.text h1 {
  max-width: 13em;
  margin: 0 auto 1.25rem;
  font-size: clamp(2.1rem, 5.4vw, 3.6rem);
  font-weight: 550;
  line-height: 1.07;
  letter-spacing: -0.032em;
  text-wrap: balance;
}
.text p {
  max-width: 36rem;
  margin: 0 auto 1.75rem;
  font-size: 1.1rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  text-wrap: balance;
}
.text .more {
  margin: 1rem auto 3.5rem;
  font-size: 0.9rem;
}
.more a {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.demo {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  max-width: 1180px;
  margin: 0 auto;
  overflow: hidden;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  box-shadow: 0 30px 70px -24px rgb(30 10 40 / 35%);
}
.dark .demo {
  box-shadow: 0 30px 80px -20px rgb(0 0 0 / 80%);
}
.out {
  background: var(--vp-c-bg-alt);
  border-left: 1px solid var(--vp-c-divider);
}
.bar {
  padding: 0.7rem 1.4rem;
  font-size: 0.85rem;
  color: var(--vp-c-text-2);
  border-bottom: 1px solid var(--vp-c-divider);
}
.bar b {
  font-weight: 500;
  color: var(--vp-c-text-1);
}
.bar.result {
  border-top: 1px solid var(--vp-c-divider);
}
.out > pre {
  padding: 1.25rem 1.4rem;
  margin: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 0.875rem;
  line-height: 1.7;
  white-space: pre-wrap;
}
.saved {
  padding: 0 1.4rem;
}
.dim {
  color: var(--vp-c-text-3);
}
.ok {
  color: var(--vp-c-green-1);
}
.out i {
  display: inline-block;
  width: 0.55em;
  height: 1.1em;
  vertical-align: text-bottom;
  background: var(--vp-c-text-2);
}
@media (max-width: 860px) {
  .sdk {
    padding-top: 3rem;
  }
  .demo {
    grid-template-columns: minmax(0, 1fr);
  }
  .out {
    border-top: 1px solid var(--vp-c-divider);
    border-left: 0;
  }
}
</style>
