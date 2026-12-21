<script setup>
// A goal's rounds: the judge marks each requirement, and what failed is the
// next round's work.
import { computed } from 'vue';
import { usePlay } from '../play.js';

const { element, step } = usePlay([500, 500, 500, 600, 1400, 1700, 900]);
const requirements = [
  { name: 'Lemma 1 has a complete proof', at: 1 },
  { name: 'Lemma 2 has a complete proof', at: 2 },
  { name: 'Lemma 3 has a complete proof', at: 3, fixed: 6 },
  { name: 'The file compiles', at: 4 },
];
const mark = (r) => {
  if (step.value < r.at) return 'run';
  if (!r.fixed || step.value >= r.fixed) return 'ok';
  return step.value >= 5 ? 'run' : 'bad';
};
const note = computed(() => {
  if (step.value >= 6) return 'Every requirement is verified. Goal met.';
  if (step.value >= 5) return 'Round 2: closing the gap in Lemma 3';
  if (step.value >= 3) return 'Lemma 3 failed: the case n = 1 is missing';
  return 'Round 1 says it is done. The judge starts fresh.';
});
</script>

<template>
  <div ref="element" class="demo goal">
    <div class="win">
      <div class="bar">
        <b>Goal: every lemma proved, and the file compiles</b>
      </div>
      <ul>
        <li v-for="r in requirements" :key="r.name">
          <span class="mark" :class="mark(r)"></span>{{ r.name }}
        </li>
      </ul>
      <p :class="{ met: step >= 6, failed: step === 3 || step === 4 }">
        {{ note }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.goal .win {
  max-width: 28rem;
  margin: 0 auto;
}
.goal ul {
  padding: 10px 18px;
}
.goal li {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 10px 0;
  font-size: 0.92rem;
  color: var(--d-text);
}
.goal p {
  padding: 13px 18px;
  font-weight: 600;
  background: var(--d-soft);
  border-top: 1px solid var(--d-line);
  transition: color 0.3s;
}
.goal .failed {
  color: var(--d-bad);
}
.goal .met {
  color: var(--d-ok);
}
</style>
