<script setup>
// A script and the agents it starts, in the order it starts them.
import { usePlay } from '../play.js';

const { element, step } = usePlay([700, 1500, 500, 500, 1500, 1500, 900]);
const agents = [
  { at: 1, ends: 2, name: 'GPT', does: 'Proof 1' },
  { at: 1, ends: 4, name: 'GPT', does: 'Proof 2' },
  { at: 1, ends: 3, name: 'GPT', does: 'Proof 3' },
  { at: 4, ends: 5, name: 'Claude', does: 'Finds the gaps' },
  { at: 5, ends: 6, name: 'Gemini', does: 'Writes it up' },
];
</script>

<template>
  <div ref="element" class="demo script-demo">
    <div class="win code"><slot /></div>
    <div class="win team">
      <ul>
        <li
          v-for="a in agents"
          :key="a.does"
          class="part"
          :class="{ on: step >= a.at }"
        >
          <span class="mark" :class="step >= a.ends ? 'ok' : 'run'"></span>
          <b>{{ a.name }}</b>
          <span>{{ a.does }}</span>
        </li>
      </ul>
      <p class="part" :class="{ on: step >= 7 }">Only the answer comes back</p>
    </div>
  </div>
</template>

<style scoped>
.script-demo {
  position: relative;
  padding: 2.5rem 2.5rem 0 0;
}
.code :deep(div[class*='language-']) {
  margin: 0;
  background: none;
  border-radius: 0;
}
.code :deep(pre) {
  padding: 14px 0;
}
.code :deep(code) {
  padding: 0 18px;
  font-size: 0.74rem;
  line-height: 1.6;
}
.code :deep(.lang),
.code :deep(.copy) {
  display: none;
}
.team {
  position: absolute;
  top: 0;
  right: 0;
  width: 15.5rem;
  padding: 12px 14px;
}
.team li {
  display: grid;
  grid-template-columns: 14px 3.6rem 1fr;
  gap: 8px;
  align-items: center;
  padding: 3px 0;
}
.team p {
  margin-top: 8px;
  padding-top: 8px;
  font-weight: 600;
  color: var(--d-accent);
  border-top: 1px solid var(--d-line);
}
@media (max-width: 860px) {
  .team {
    position: static;
    width: auto;
    margin-top: 0.75rem;
  }
  .script-demo {
    padding: 0;
  }
}
</style>
