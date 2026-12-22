<script setup>
// What a model reads on each request: every earlier result, or one return.
const TURNS = 7;
const turns = Array.from({ length: TURNS }, (_, i) => ({
  x: 24 + i * 42,
  results: Array.from({ length: i }, (_, k) => 172 - k * 20),
}));
const calls = Array.from({ length: 12 }, (_, i) => ({
  x: 536 + (i % 4) * 42,
  y: 78 + Math.floor(i / 4) * 32,
}));
</script>

<template>
  <div class="fig" tabindex="0" role="group" aria-label="Context per request">
    <svg
      viewBox="0 0 720 262"
      role="img"
      aria-label="Calling one tool at a time, each request carries every earlier result. With a script, the results stay in the script and the next request carries only what it returned."
    >
      <text class="name" x="24" y="24">One tool at a time</text>
      <g v-for="t in turns" :key="t.x">
        <rect class="prompt" :x="t.x" y="192" width="34" height="22" rx="3" />
        <rect
          v-for="y in t.results"
          :key="y"
          class="result"
          :x="t.x"
          :y="y"
          width="34"
          height="16"
          rx="3"
        />
      </g>
      <text class="note" x="24" y="244">
        Each request carries every earlier result
      </text>

      <path class="rule" d="M352 12V250" />

      <text class="name" x="386" y="24">One script</text>
      <rect class="prompt" x="386" y="192" width="34" height="22" rx="3" />
      <rect class="prompt" x="428" y="192" width="34" height="22" rx="3" />
      <rect class="answer" x="428" y="172" width="34" height="16" rx="3" />
      <rect class="box" x="520" y="44" width="180" height="134" rx="8" />
      <text class="note" x="536" y="66">script</text>
      <rect
        v-for="c in calls"
        :key="`${c.x},${c.y}`"
        class="result"
        :x="c.x"
        :y="c.y"
        width="22"
        height="18"
        rx="3"
      />
      <path class="flow" d="M403 186C403 110 440 92 512 92M505 87l7 5-7 5" />
      <path
        class="flow"
        d="M520 160C490 160 485 180 468 180M475 175l-7 5 7 5"
      />
      <text class="note" x="386" y="244">
        Results stay in the script. One answer returns
      </text>
    </svg>
  </div>
</template>

<style scoped>
.fig svg {
  min-width: 38rem;
}
.prompt {
  fill: var(--fig-line);
}
.result {
  fill: color-mix(in srgb, var(--fig-c) 45%, transparent);
}
.answer {
  fill: var(--vp-c-brand-1);
}
.box {
  fill: none;
  stroke: var(--fig-line);
  stroke-width: 1.5;
}
.rule {
  stroke: var(--vp-c-divider);
}
.flow {
  fill: none;
  stroke: var(--vp-c-text-3);
  stroke-width: 1.5;
}
</style>
