<script setup>
// One problem worked by several agents, drawn as lines over time. A child
// leaves its parent's line where it starts and joins it where it returns.
const lane = (x0, from, to, x1) =>
  `M${x0} ${from}C${x0 + 45} ${from} ${x0 + 25} ${to} ${x0 + 70} ${to}H${x1 - 70}C${x1 - 25} ${to} ${x1 - 45} ${from} ${x1} ${from}`;

const lanes = [
  {
    d: lane(130, 200, 50, 560),
    tone: 'a',
    name: 'Claude · Lean',
    at: [206, 40],
  },
  {
    d: lane(130, 200, 120, 560),
    tone: 'c',
    name: 'Gemini · writing',
    at: [206, 110],
  },
  {
    d: lane(130, 200, 300, 560),
    tone: 'b',
    name: 'GPT · math',
    at: [168, 324],
  },
  {
    d: lane(270, 300, 250, 480),
    tone: 'b',
    name: 'GPT · case 1',
    at: [335, 240],
  },
  {
    d: lane(270, 300, 350, 480),
    tone: 'd',
    name: 'DeepSeek · case 2',
    at: [320, 372],
  },
  {
    d: lane(610, 200, 120, 790),
    tone: 'main',
    name: 'Checker',
    at: [672, 110],
  },
  {
    d: lane(840, 200, 120, 1010),
    tone: 'main',
    name: 'Checker',
    at: [897, 110],
  },
];
const forks = [
  [130, 200],
  [270, 300],
  [480, 300],
  [560, 200],
  [610, 200],
  [840, 200],
];
const steps = [
  { x: 130, text: 'Split the problem' },
  { x: 270, text: 'Split it again' },
  { x: 560, text: 'Combine' },
  { x: 700, text: 'Check' },
  { x: 815, text: 'Fix' },
  { x: 925, text: 'Check again' },
];
</script>

<template>
  <div class="fig" tabindex="0" role="group" aria-label="Agents over time">
    <svg
      viewBox="0 0 1080 420"
      role="img"
      aria-label="An agent gives the math to GPT, the writing to Gemini and the Lean proof to Claude. GPT splits its part into two cases. The results are combined, a separate checker finds a failure, it is fixed, and a second check passes."
    >
      <g class="guides">
        <path v-for="s in steps" :key="s.text" :d="`M${s.x} 20V385`" />
      </g>
      <path
        class="lane main"
        d="M40 200H130M560 200H610M790 200H840M1010 200H1040"
      />
      <path class="lane main wait" d="M130 200H560M610 200H790M840 200H1010" />
      <path
        v-for="l in lanes"
        :key="l.d"
        class="lane"
        :class="l.tone"
        :d="l.d"
      />
      <circle
        v-for="f in forks"
        :key="f.join()"
        class="node"
        :cx="f[0]"
        :cy="f[1]"
        r="5"
      />
      <text
        v-for="l in lanes"
        :key="l.d"
        class="name"
        :class="l.tone"
        :x="l.at[0]"
        :y="l.at[1]"
      >
        {{ l.name }}
      </text>

      <circle class="end start" cx="40" cy="200" r="8" />
      <text class="name" x="32" y="180">Your agent</text>
      <circle class="end fail" cx="790" cy="200" r="8" />
      <text class="note" x="790" y="228" text-anchor="middle">
        1 claim fails
      </text>
      <circle class="end ok" cx="1040" cy="200" r="11" />
      <path class="tick" d="M1035 200l4 4 7-8" />
      <text class="note" x="1040" y="232" text-anchor="middle">Verified</text>

      <text
        v-for="s in steps"
        :key="s.text"
        class="step"
        :x="s.x"
        y="408"
        text-anchor="middle"
      >
        {{ s.text }}
      </text>
    </svg>
  </div>
</template>

<style scoped>
.wait {
  stroke-width: 1.5;
  stroke-dasharray: 2 6;
}
.start {
  fill: var(--vp-c-brand-1);
}
.tick {
  fill: none;
  stroke: var(--vp-c-bg);
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.fig svg {
  min-width: 46rem;
}
</style>
