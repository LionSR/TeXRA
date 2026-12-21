<script setup>
// The desktop app on a very large task: the conversation with its list of
// agents (packages/texra/src/ui/progress/components/BackgroundTasksPanel.ts)
// and the paper the groups keep together. It plays once; a group and the part
// of the paper it wrote point at each other. The counts are an illustration.
// The mathematics is real: the strong-coupling gap is Osterwalder and Seiler
// (1978), the massless phase of compact U(1) is Guth (1980) and Fröhlich and
// Spencer (1982).
import { computed, ref } from 'vue';
import { useCounts, usePlay } from '../play.js';

const { element, step, play } = usePlay([
  500, 900, 700, 700, 700, 1100, 1500, 1300, 1300,
]);

// Agents, running and failed after each step.
const COUNTS = [
  [0, 0, 0],
  [1, 1, 0],
  [9, 9, 0],
  [74, 70, 0],
  [310, 214, 2],
  [655, 240, 4],
  [902, 171, 6],
  [1204, 307, 6],
  [1204, 307, 6],
  [1204, 307, 6],
];
const counts = useCounts(() => COUNTS[step.value]);
const summary = computed(() => {
  const [agents, running, failed] = counts.value;
  return [
    `${agents} agents`,
    `${running} running`,
    `${Math.max(0, agents - running - failed)} completed`,
    `${failed} failed`,
  ].join(' · ');
});

const groups = [
  {
    at: 2,
    id: 'holds',
    name: 'Strong coupling',
    ends: 5,
    now: 'Proving decay for small β',
    then: 'The gap holds, proved two ways',
    time: '2h',
  },
  {
    at: 2,
    id: 'holds',
    name: 'Second proof',
    ends: 4,
    now: 'Working without the first proof',
    then: 'Same rate of decay',
    time: '1h',
    inner: true,
  },
  {
    at: 3,
    id: 'open',
    name: 'Continuum limit',
    now: 'Comparing 40 drafts of one step',
    time: '3h',
  },
  {
    at: 4,
    id: 'open',
    name: 'Large fields',
    now: 'Bounding the rare regions',
    time: '48m',
    inner: true,
  },
  {
    at: 4,
    id: 'broken',
    name: 'Refute everything',
    ends: 6,
    now: 'Testing the argument on U(1)',
    then: 'Broke the leading argument',
    time: '2h',
  },
  {
    at: 7,
    id: 'new',
    name: 'Stochastic quantization',
    now: 'A new direction, 302 agents',
    time: 'now',
    fresh: true,
  },
];

const picked = ref(null);
const shown = (at) => ({ on: step.value >= at });
const part = (id, at) => ({
  part: true,
  on: step.value >= at,
  picked: picked.value === id,
});
</script>

<template>
  <div
    ref="element"
    class="demo task"
    role="group"
    aria-label="An illustration of the TeXRA desktop app with 1,204 agents on the Yang–Mills mass gap"
  >
    <div class="win">
      <div class="bar">
        <span class="light"></span><span class="light"></span
        ><span class="light"></span>
        <b>yang-mills</b>
        <button type="button" class="again" @click="play">Replay</button>
      </div>
      <div class="panes">
        <div class="chat">
          <p class="ask part" :class="shown(1)">
            Work on the Yang–Mills mass gap. Build as many groups as you need,
            and have one try to refute everything.
          </p>
          <p class="counts part" :class="shown(2)">{{ summary }}</p>
          <ul class="groups" @mouseleave="picked = null">
            <li
              v-for="g in groups"
              :key="g.name"
              class="part"
              :class="[shown(g.at), { inner: g.inner, fresh: g.fresh }]"
            >
              <button
                type="button"
                :class="{ picked: picked === g.id }"
                @mouseenter="picked = g.id"
                @focus="picked = g.id"
                @click="picked = g.id"
              >
                <span
                  class="mark"
                  :class="g.ends && step >= g.ends ? 'ok' : 'run'"
                ></span>
                <b class="clip">{{ g.name }}</b>
                <span class="clip">{{
                  g.ends && step >= g.ends ? g.then : g.now
                }}</span>
                <span class="time">{{ g.time }}</span>
              </button>
            </li>
          </ul>
          <p class="reply part" :class="shown(8)">
            The refuters broke our leading argument: it would give U(1) a gap
            too. I opened a new group on stochastic quantization.
          </p>
        </div>

        <div class="paper">
          <p class="file">what-holds.pdf</p>
          <h3>The mass gap: what holds</h3>
          <p :class="part('holds', 5)">
            <strong>Holds.</strong> On the lattice at strong coupling,
            correlations decay:
            <span class="eq"
              >|⟨O<sub>0</sub>O<sub>x</sub>⟩ − ⟨O<sub>0</sub>⟩⟨O<sub>x</sub>⟩| ≤
              C e<sup>−m|x|</sup>, &nbsp;m &gt; 0.</span
            >
          </p>
          <p :class="part('broken', 3)">
            <strong>{{ step >= 6 ? 'Refuted.' : 'Conjectured.' }}</strong>
            {{
              step >= 6
                ? 'Compactness alone cannot give the gap at every coupling: compact U(1) in four dimensions has none at weak coupling.'
                : 'Compactness alone gives the gap at every coupling.'
            }}
          </p>
          <p :class="part('open', 4)">
            <strong>Open.</strong> The gap survives the continuum limit:
            <span class="eq">m(a) / a ≥ Δ &gt; 0 &nbsp;as a → 0.</span>
          </p>
          <p class="next" :class="part('new', 7)">
            <strong>New direction.</strong> Reach the measure as the long-time
            limit of a stochastic flow:
            <span class="eq"
              >∂<sub>t</sub>A = −D<sub>A</sub><sup>∗</sup>F<sub>A</sub> +
              ξ.</span
            >
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.task {
  container-type: inline-size;
}
.again {
  margin-left: auto;
  padding: 1px 8px;
  font: inherit;
  color: var(--d-faint);
  cursor: pointer;
  background: none;
  border: 1px solid var(--d-line);
  border-radius: 6px;
}
.again:hover {
  color: var(--d-text);
}
.panes {
  display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr);
}
.chat {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px;
}
.ask {
  align-self: flex-end;
  max-width: 88%;
  padding: 10px 14px !important;
  color: var(--d-text);
  background: var(--d-soft);
  border-radius: 12px;
}
.counts {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--d-text);
}
.groups li.inner {
  margin-left: 20px;
}
.groups button {
  display: grid;
  grid-template-columns: 14px minmax(0, 9.5rem) minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  width: 100%;
  padding: 7px 8px;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
  background: none;
  border: 0;
  border-radius: 8px;
}
.groups li.inner button {
  grid-template-columns: 14px minmax(0, 8.25rem) minmax(0, 1fr) auto;
}
.groups button.picked {
  background: var(--d-soft);
}
.groups button:focus-visible,
.again:focus-visible {
  outline: 2px solid var(--d-accent);
}
.groups .fresh button {
  background: color-mix(in srgb, var(--d-new) 11%, transparent);
}
.groups .fresh b,
.groups .fresh .time {
  color: var(--d-new);
}
.groups .fresh .mark::before {
  border-top-color: var(--d-new);
}
.time {
  font-size: 0.74rem;
  font-variant-numeric: tabular-nums;
  color: var(--d-faint);
}
.reply {
  color: var(--d-text);
}

/* Paper is white in both modes. */
.paper {
  padding: 22px 26px 26px;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 0.9rem;
  line-height: 1.6;
  color: #1a1a1a;
  background: #fdfcf9;
  border-left: 1px solid var(--d-line);
}
.paper .file {
  margin-bottom: 14px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
  color: #77717d;
}
.paper h3 {
  margin: 0 0 12px;
  font-size: 1.15rem;
  font-weight: 700;
  color: inherit;
}
.paper > .part {
  margin: 0 -10px 4px;
  padding: 7px 10px;
  border-radius: 8px;
}
.paper > .part.picked {
  background: #f1ebf4;
}
.paper .eq {
  display: block;
  padding: 5px 0 2px;
  font-style: italic;
  text-align: center;
}
.paper sub,
.paper sup {
  font-size: 0.7em;
  line-height: 0;
}
.paper .next strong {
  color: #b0186a;
}
@container (max-width: 700px) {
  .panes {
    grid-template-columns: minmax(0, 1fr);
  }
  .paper {
    border-top: 1px solid var(--d-line);
    border-left: 0;
  }
  .chat {
    padding: 16px;
  }
}
@container (max-width: 480px) {
  .groups button,
  .groups li.inner button {
    grid-template-columns: 14px minmax(0, 1fr) auto;
  }
  .groups b + .clip {
    display: none;
  }
}
</style>
