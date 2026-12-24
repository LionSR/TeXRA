<script setup>
// Things made with TeXRA, adrift around the slotted call to action: first
// pages, a theorem and figures, each linked to its source. Nearer sheets
// follow the pointer more.
import { ref } from 'vue';
import { withBase } from 'vitepress';

// gaussianx: mean position of a Kerr oscillator over one revival period, from
// its documentation (kerr_revival.svg).
const ONE_STATE =
  'M10.0 16.9 12.4 18.0 14.7 21.1 17.1 26.3 19.5 33.3 21.8 41.9 24.2 52.0 26.6 63.1 28.9 75.1 31.3 87.4 33.7 99.9 36.1 112.0 38.4 123.5 40.8 134.1 43.2 143.3 45.5 151.0 47.9 157.0 50.3 161.0 52.6 162.9 55.0 162.7 57.4 160.4 59.7 156.1 62.1 149.8 64.5 141.8 66.8 132.3 69.2 121.6 71.6 109.9 73.9 97.7 76.3 85.2 78.7 72.9 81.0 61.1 83.4 50.1 85.8 40.3 88.2 31.9 90.5 25.2 92.9 20.4 95.3 17.6 97.6 17.0 100.0 18.4 102.4 21.9 104.7 27.4 107.1 34.7 109.5 43.6 111.8 53.9 114.2 65.2 116.6 77.2 118.9 89.6 121.3 102.0 123.7 114.1 126.0 125.5 128.4 135.8 130.8 144.8 133.1 152.2 135.5 157.8 137.9 161.5 140.3 163.0 142.6 162.5 145.0 159.8 147.4 155.1 149.7 148.5 152.1 140.2 154.5 130.5 156.8 119.6 159.2 107.8 161.6 95.5 163.9 83.1 166.3 70.8 168.7 59.1 171.0 48.3 173.4 38.7 175.8 30.6 178.1 24.3 180.5 19.8 182.9 17.4 185.2 17.0 187.6 18.9 190.0 22.7 192.4 28.5 194.7 36.1 197.1 45.3 199.5 55.8 201.8 67.2 204.2 79.4 206.6 91.8 208.9 104.2 211.3 116.1 213.7 127.3 216.0 137.5 218.4 146.2 220.8 153.3 223.1 158.6 225.5 161.9 227.9 163.1 230.2 162.1 232.6 159.1 235.0 154.1 237.3 147.2 239.7 138.6 242.1 128.7 244.5 117.6 246.8 105.7 249.2 93.3 251.6 80.9 253.9 68.7 256.3 57.2 258.7 46.6 261.0 37.2 263.4 29.4 265.8 23.3 268.1 19.2 270.5 17.2 272.9 17.2 275.2 19.4 277.6 23.6 280.0 29.8 282.3 37.6 284.7 47.1 287.1 57.7 289.5 69.3 291.8 81.5 294.2 94.0 296.6 106.3 298.9 118.2 301.3 129.2 303.7 139.1 306.0 147.6 308.4 154.4 309.6 157.1';
const SIX_STATES =
  'M10.0 16.9 12.4 18.1 14.7 21.6 17.1 27.3 19.5 34.8 21.8 43.8 24.2 53.9 26.6 64.7 28.9 75.7 31.3 86.4 33.7 96.5 36.1 105.7 38.4 113.6 40.8 120.2 43.2 125.3 45.5 128.9 47.9 131.1 50.3 131.9 52.6 131.5 55.0 130.2 57.4 128.0 59.7 125.2 62.1 122.0 64.5 118.5 66.8 114.9 69.2 111.3 71.6 107.7 73.9 104.4 76.3 101.2 78.7 98.4 81.0 95.8 83.4 93.5 85.8 91.5 88.2 89.9 90.5 88.4 92.9 87.3 95.3 86.4 97.6 85.6 100.0 85.1 102.4 84.7 104.7 84.5 107.1 84.3 109.5 84.3 111.8 84.3 114.2 84.4 116.6 84.5 118.9 84.6 121.3 84.7 123.7 84.9 126.0 85.0 128.4 85.2 130.8 85.3 133.1 85.5 135.5 85.6 137.9 85.7 140.3 85.9 142.6 86.0 145.0 86.1 147.4 86.1 149.7 86.1 152.1 86.1 154.5 86.1 156.8 86.0 159.2 85.9 161.6 85.8 163.9 85.7 166.3 85.5 168.7 85.4 171.0 85.3 173.4 85.2 175.8 85.1 178.1 85.0 180.5 85.0 182.9 85.0 185.2 85.0 187.6 85.0 190.0 85.0 192.4 84.9 194.7 84.9 197.1 84.9 199.5 84.8 201.8 84.8 204.2 84.7 206.6 84.7 208.9 84.7 211.3 84.7 213.7 84.8 216.0 85.0 218.4 85.3 220.8 85.7 223.1 86.3 225.5 87.0 227.9 87.9 230.2 89.0 232.6 90.4 235.0 92.1 237.3 94.0 239.7 96.3 242.1 98.9 244.5 101.8 246.8 105.0 249.2 108.5 251.6 112.1 253.9 115.9 256.3 119.6 258.7 123.2 261.0 126.4 263.4 129.1 265.8 131.1 268.1 132.1 270.5 132.1 272.9 130.8 275.2 128.2 277.6 124.0 280.0 118.4 282.3 111.2 284.7 102.8 287.1 93.2 289.5 82.8 291.8 71.9 294.2 60.9 296.6 50.2 298.9 40.4 301.3 31.9 303.7 25.0 306.0 20.1 308.4 17.4 309.6 17.0';

// Quantum codes found at logical orders 2 to 18, read off Fig. 4a of
// arXiv:2510.20728. One dot is about ten codes.
const CODES = [
  21, 50, 40, 1180, 483, 1610, 86, 975, 598, 2150, 655, 2810, 1315, 1055, 37,
  715, 320,
];
const dots = CODES.flatMap((count, column) =>
  Array.from({ length: Math.ceil(count / 10) }, (_, n) => ({
    x: 14 + column * 17.6 + (n % 5) * 2.9,
    y: 168 - Math.floor(n / 5) * 2.7,
  })),
);

// The two-dimensional area law: the entropy of a region of the lattice is at
// most a constant times the number of edges its boundary cuts.
const REGION = [
  '............',
  '....####....',
  '...######...',
  '..########..',
  '..#######...',
  '....#####...',
  '............',
];
const inside = (x, y) => REGION[y]?.[x] === '#';
const lattice = REGION.flatMap((row, y) =>
  Array.from(row, (_, x) => ({ x, y, in: inside(x, y) })),
);
const edges = lattice.flatMap(({ x, y }) =>
  [
    [x + 1, y],
    [x, y + 1],
  ]
    .filter(([a, b]) => a < REGION[0].length && b < REGION.length)
    .map(([a, b]) => ({
      d: `M${20 + x * 16} ${42 + y * 16}L${20 + a * 16} ${42 + b * 16}`,
      cut: inside(x, y) !== inside(a, b),
    })),
);

// The end of uniformAreaLaw_elementary, TNLean/PEPS/AreaLaw.
const THEOREM = [
  'theorem uniformAreaLaw_elementary …',
  '',
  '  ManyBody.regionEntropy Ω A ≤',
  '    uniformAreaLawConstantElementary q R J Δ *',
  '      (edgeBoundary (planeDomainGraph Λ) A).card',
];

// Where each sheet hangs on a wide screen: left and top in percent, width in
// pixels, tilt in degrees, depth from 0 (far) to 1 (near).
const SHEETS = [
  {
    kind: 'page',
    name: 'tnlean',
    title: 'Multi-agent Autoformalization of Tensor Network Theory',
    href: 'https://arxiv.org/abs/2607.07857',
    at: [3, 5, 218, -5, 0.8],
  },
  {
    kind: 'area',
    title: 'The 2D area law from OpenAI’s manuscript, formalized in TNLean',
    href: 'https://sirui-lu.com/TNLean/openai-area-law-peps-proof/',
    at: [23, 1, 250, 3, 0.35],
  },
  {
    kind: 'page',
    name: 'physics',
    title: 'Can Theoretical Physics Research Benefit from Language Agents?',
    href: 'https://arxiv.org/abs/2506.06214',
    at: [48, -3, 172, -2, 0.2],
  },
  {
    kind: 'codes',
    title: '14,116 new quantum codes, certified in Lean',
    href: 'https://arxiv.org/abs/2510.20728',
    at: [64, 4, 262, -3, 0.5],
  },
  {
    kind: 'page',
    name: 'codes',
    title: 'Co-Designing Quantum Codes with Transversal Diagonal Gates',
    href: 'https://arxiv.org/abs/2510.20728',
    at: [82, 16, 212, 5, 0.9],
  },
  {
    kind: 'lean',
    title: 'The area law in Lean: entropy bounded by the edges cut',
    href: 'https://github.com/LionSR/TNLean',
    at: [5, 62, 372, 3, 1],
  },
  {
    kind: 'gauge',
    title: 'The fundamental theorem of matrix product states, proved in TNLean',
    href: 'https://sirui-lu.com/TNLean/',
    at: [36, 74, 262, 3, 0.4],
  },
  {
    kind: 'revival',
    title: 'gaussianx: a quantum state falls apart, then returns',
    href: 'https://sirui-lu.com/gaussianx/',
    at: [61, 66, 330, -4, 0.75],
  },
];

const pointer = ref({ x: 0, y: 0 });
function follow(event) {
  if (event.pointerType !== 'mouse') return;
  const box = event.currentTarget.getBoundingClientRect();
  pointer.value = {
    x: (event.clientX - box.left) / box.width - 0.5,
    y: (event.clientY - box.top) / box.height - 0.5,
  };
}
</script>

<template>
  <div
    class="adrift"
    :style="{ '--px': pointer.x, '--py': pointer.y }"
    @pointermove="follow"
  >
    <div class="centre"><slot /></div>
    <a
      v-for="({ kind, name, title, href, at }, n) in SHEETS"
      :key="title"
      :href="href"
      :aria-label="title"
      class="sheet"
      :class="kind"
      :style="{
        '--x': at[0],
        '--y': at[1],
        '--w': at[2],
        '--tilt': at[3],
        '--near': at[4],
        '--n': n,
      }"
    >
      <span class="body">
        <img
          v-if="kind === 'page'"
          :src="withBase(`/work/${name}.webp`)"
          width="527"
          height="682"
          alt=""
          loading="lazy"
        />
        <code v-else-if="kind === 'lean'"
          ><span v-for="(line, i) in THEOREM" :key="i">{{ line }}</span></code
        >
        <svg v-else viewBox="0 0 320 180" aria-hidden="true">
          <template v-if="kind === 'area'">
            <path
              v-for="edge in edges"
              :key="edge.d"
              :class="edge.cut ? 'cut' : 'edge'"
              :d="edge.d"
            />
            <circle
              v-for="site in lattice"
              :key="`${site.x} ${site.y}`"
              :class="{ out: !site.in }"
              :cx="20 + site.x * 16"
              :cy="42 + site.y * 16"
              r="3"
            />
            <text x="262" y="96"><tspan>S(A) ≤ C |∂A|</tspan></text>
          </template>
          <template v-else-if="kind === 'gauge'">
            <path class="wire" d="M22 104H94M52 104V62" />
            <circle cx="52" cy="104" r="5.5" />
            <text x="52" y="132">B</text>
            <text x="116" y="110">=</text>
            <path class="wire" d="M138 104H304M221 104V62" />
            <rect class="gauge" x="152" y="90" width="34" height="28" rx="4" />
            <text x="169" y="110">X</text>
            <circle cx="221" cy="104" r="5.5" />
            <text x="221" y="132">A</text>
            <rect class="gauge" x="250" y="90" width="42" height="28" rx="4" />
            <text x="271" y="110">X⁻¹</text>
          </template>
          <template v-else-if="kind === 'revival'">
            <path class="axis" d="M10 90H310" />
            <path class="one" :d="ONE_STATE" />
            <path class="six" :d="SIX_STATES" />
          </template>
          <template v-else>
            <circle
              v-for="(dot, n) in dots"
              :key="n"
              :cx="dot.x"
              :cy="dot.y"
              r="1.05"
            />
          </template>
        </svg>
      </span>
      <small>{{ title }}</small>
    </a>
  </div>
</template>

<style scoped>
.adrift {
  position: relative;
  max-width: 1320px;
  height: 840px;
  margin: 0 auto;

  --ink: #7a2f86;
  --warm: #c4623f;
  --sheet: #fff;
}
.dark .adrift {
  --ink: #d9a5e3;
  --warm: #f0a07e;
  --sheet: #1b1822;
}
.centre {
  position: absolute;
  top: 47%;
  left: 50%;
  z-index: 3;
  width: 30rem;
  text-align: center;
  transform: translate(-50%, -50%);
}
.sheet {
  position: absolute;
  top: calc(var(--y) * 1%);
  left: calc(var(--x) * 1%);
  z-index: calc(1 + round(var(--near)));
  width: calc(var(--w) * 1px);
  color: var(--vp-c-text-2);
  text-decoration: none;
  transform: translate(
    calc(var(--px) * var(--near) * -70px),
    calc(var(--py) * var(--near) * -50px)
  );
  transition: transform 0.5s cubic-bezier(0.2, 0.7, 0.2, 1);
}
.body {
  display: block;
  overflow: hidden;
  background: var(--sheet);
  border-radius: 6px;
  outline: 1px solid rgb(120 110 130 / 18%);
  box-shadow: 0 calc(8px + var(--near) * 26px) calc(20px + var(--near) * 44px)
    calc(-8px - var(--near) * 6px) rgb(30 10 40 / 32%);
  transform: rotate(calc(var(--tilt) * 1deg));
  transition: transform 0.35s ease;
  animation: drift calc(9s + var(--n) * 1.3s) ease-in-out calc(var(--n) * -2.1s)
    infinite alternate;
}
@keyframes drift {
  from {
    translate: 0 -7px;
  }
  to {
    translate: 0 9px;
  }
}
.sheet:hover,
.sheet:focus-visible {
  z-index: 5;
}
.sheet:hover .body,
.sheet:focus-visible .body {
  transform: rotate(0) scale(1.06);
}
.sheet small {
  position: absolute;
  top: calc(100% + 1.1rem);
  right: -2rem;
  left: -2rem;
  font-size: 0.8rem;
  line-height: 1.35;
  text-align: center;
  text-wrap: balance;
  opacity: 0;
  transition: opacity 0.2s ease;
}
.sheet:hover small,
.sheet:focus-visible small {
  opacity: 1;
}
.sheet img {
  display: block;
  width: 100%;
  height: auto;
  margin: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}
.dark .sheet img {
  filter: brightness(0.86);
}
.sheet code {
  display: block;
  padding: 1rem 1.1rem;
  overflow: hidden;
  font-size: 0.72rem;
  line-height: 1.65;
  color: var(--vp-c-text-1);
  text-align: left;
  white-space: pre;
  background: none;
}
.sheet code span {
  display: block;
  min-height: 0.6em;
}
.sheet code span:first-child {
  color: var(--ink);
}
.sheet svg {
  display: block;
  width: 100%;
  height: auto;
}
.sheet path {
  fill: none;
  stroke-linejoin: round;
}
.sheet .wire {
  stroke: var(--ink);
  stroke-width: 1.5;
}
.sheet .edge {
  stroke: var(--vp-c-text-3);
  stroke-width: 0.7;
  opacity: 0.6;
}
.sheet .cut {
  stroke: var(--warm);
  stroke-width: 2.4;
}
.sheet text {
  font:
    italic 17px Georgia,
    'Times New Roman',
    serif;
  text-anchor: middle;
  fill: var(--vp-c-text-1);
}
.sheet circle {
  fill: var(--ink);
}
.sheet .out {
  fill: var(--vp-c-text-3);
}
.sheet .gauge {
  fill: var(--sheet);
  stroke: var(--ink);
  stroke-width: 1.5;
}
.sheet .axis {
  stroke: var(--vp-c-divider);
}
.sheet .one {
  stroke: var(--warm);
  stroke-width: 1.2;
  opacity: 0.55;
}
.sheet .six {
  stroke: var(--ink);
  stroke-width: 2.4;
}

/* Too narrow to hang them around the centre: two loose columns below it. */
@media (max-width: 1100px) {
  .adrift {
    height: auto;
    padding: 0 0.25rem;
    columns: 2;
    column-gap: 1.25rem;
  }
  .centre {
    position: static;
    width: auto;
    margin-bottom: 2.5rem;
    transform: none;
    column-span: all;
  }
  .sheet {
    position: static;
    display: block;
    width: auto;
    margin-bottom: 1.75rem;
    break-inside: avoid;
    transform: none;
  }
  .body {
    transform: rotate(calc(var(--tilt) * 0.4deg));
  }
  .sheet small {
    display: none;
  }
  .sheet code {
    padding: 0.6rem;
    font-size: 0.36rem;
  }
}
@media (prefers-reduced-motion: reduce) {
  .body {
    animation: none;
  }
  .sheet {
    transition: none;
  }
}
</style>
