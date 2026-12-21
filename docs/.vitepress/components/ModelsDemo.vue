<script setup>
// The parts of one direction and the model on each. One part is stuck until a
// new model takes it over. An illustration.
import { computed } from 'vue';
import { usePlay } from '../play.js';

const { element, step } = usePlay([1800, 1500, 2200]);
const stuck = computed(
  () =>
    [
      { mark: 'bad', note: 'Stuck after three rounds', model: 'GPT-6.2 Sol' },
      { mark: 'bad', note: 'A new model is out', model: 'Next release' },
      { mark: 'run', note: 'Starting from the notes', model: 'Next release' },
      {
        mark: 'ok',
        note: 'Bound found, now being checked',
        model: 'Next release',
      },
    ][step.value],
);
const parts = computed(() => [
  {
    name: 'Literature',
    mark: 'ok',
    note: 'Known results collected',
    model: 'DeepSeek V4 Pro',
  },
  {
    name: 'Strong coupling',
    mark: 'ok',
    note: 'Proved two ways',
    model: 'GPT-6.2 Sol',
  },
  { name: 'Large fields', ...stuck.value, fresh: step.value > 0 },
  {
    name: 'Referee',
    mark: 'run',
    note: 'Looking for gaps in section 2',
    model: 'Opus 5.6',
  },
  {
    name: 'Numerics',
    mark: 'run',
    note: 'Three lattice spacings',
    model: 'Kimi K3.1 Pro',
  },
  {
    name: 'Lean',
    mark: 'run',
    note: 'Stating the decay bound',
    model: 'Grok 4.7',
  },
  {
    name: 'Refute everything',
    mark: 'run',
    note: 'Trying SU(2) first',
    model: 'Fable 5.2',
  },
  {
    name: 'Write-up',
    mark: 'ok',
    note: 'Section 1 drafted',
    model: 'Gemini 4 Carbon',
  },
]);
</script>

<template>
  <div ref="element" class="demo models">
    <div class="win">
      <div class="bar">
        <span class="light"></span><span class="light"></span
        ><span class="light"></span><b>yang-mills</b>
      </div>
      <ul>
        <li v-for="p in parts" :key="p.name" :class="{ fresh: p.fresh }">
          <span class="mark" :class="p.mark"></span>
          <b class="clip">{{ p.name }}</b>
          <span class="clip note">{{ p.note }}</span>
          <span class="model">{{ p.model }}</span>
        </li>
      </ul>
      <p>
        Anthropic, OpenAI, Google, xAI, DeepSeek, Moonshot, Qwen, GLM, MiniMax,
        Meta
      </p>
    </div>
  </div>
</template>

<style scoped>
.models .win {
  max-width: 36rem;
  margin: 0 auto;
}
.models ul {
  padding: 6px;
}
.models li {
  display: grid;
  grid-template-columns: 14px 8rem minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 7px 10px;
  border-radius: 8px;
  transition: background-color 0.4s;
}
.models .model {
  padding: 1px 8px;
  font-size: 0.74rem;
  color: var(--d-text);
  background: var(--d-soft);
  border: 1px solid var(--d-line);
  border-radius: 6px;
  transition:
    color 0.4s,
    border-color 0.4s;
}
.models .fresh {
  background: color-mix(in srgb, var(--d-new) 10%, transparent);
}
.models .fresh .model {
  color: var(--d-new);
  background: none;
  border-color: currentColor;
}
.models p {
  padding: 10px 16px;
  font-size: 0.74rem;
  color: var(--d-faint);
  background: var(--d-soft);
  border-top: 1px solid var(--d-line);
}
@media (max-width: 480px) {
  .models li {
    grid-template-columns: 14px minmax(0, 1fr) auto;
  }
  .models .note {
    display: none;
  }
}
</style>
