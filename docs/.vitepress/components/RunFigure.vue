<script setup>
// One run's saved steps: a crash, the resume after it, and a fork.
const before = [40, 110, 180, 250, 320];
const after = [450, 520, 590, 660];
const forked = [320, 390, 460];
</script>

<template>
  <div class="fig" tabindex="0" role="group" aria-label="A run over time">
    <svg
      viewBox="0 0 720 210"
      role="img"
      aria-label="A run saves each step. After a crash it continues from its last saved step. A fork leaves from an earlier turn and goes its own way."
    >
      <path class="lane main" d="M40 130H350M425 130H690" />
      <path class="gap" d="M350 130H425" />
      <path class="lane c" d="M180 130C225 130 205 50 250 50H490" />
      <circle
        v-for="x in before"
        :key="x"
        class="step-dot"
        :cx="x"
        cy="130"
        r="6"
      />
      <circle
        v-for="x in after"
        :key="x"
        class="step-dot"
        :cx="x"
        cy="130"
        r="6"
      />
      <circle
        v-for="x in forked"
        :key="x"
        class="step-dot forked"
        :cx="x"
        cy="50"
        r="6"
      />
      <path class="cross" d="M381 123l14 14M395 123l-14 14" />
      <text class="name c" x="255" y="34">Fork</text>
      <text class="note" x="40" y="162">Each step is a saved row</text>
      <text class="note" x="388" y="162" text-anchor="middle">Crash</text>
      <text class="note" x="450" y="162">Resume from the last row</text>
      <text class="note" x="505" y="55">Try another route</text>
    </svg>
  </div>
</template>

<style scoped>
.fig svg {
  min-width: 36rem;
}
.gap {
  fill: none;
  stroke: var(--fig-line);
  stroke-width: 2;
  stroke-dasharray: 3 6;
}
.cross {
  stroke: var(--fig-fail);
  stroke-width: 2.5;
  stroke-linecap: round;
}
.step-dot {
  fill: var(--vp-c-bg);
  stroke: var(--vp-c-brand-1);
  stroke-width: 2.5;
}
.forked {
  stroke: var(--fig-c);
}
</style>
