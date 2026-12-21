<script setup>
// The desktop app on one task: the project rail (Bot above Projects), the
// conversation, and the files it changed. Tool rows and tabs both pick the
// file on the right. Mirrors packages/desktop/src/renderer (projectRail.ts,
// desktopShell.ts). The sample is real mathematics: the Lean proof compiles as
// shown with core Lean 4 and uses no `sorry`.
import { ref } from 'vue';

const view = ref('diff');

// Odd entries are the keywords.
const proof = `theorem a_le_two_pow (a : Nat → Nat)
    (h0 : a 0 ≤ 1) (h1 : a 1 ≤ 2)
    (step : ∀ n, a (n + 2) = a (n + 1) + a n) :
    ∀ n, a n ≤ 2 ^ n
  | 0 => h0
  | 1 => h1
  | n + 2 => by
    have hn := a_le_two_pow a h0 h1 step n
    have hs := a_le_two_pow a h0 h1 step (n + 1)
    rw [step]; grind`.split(/\b(theorem|by|have|rw|grind)\b/);

const projects = [
  {
    initials: 'GB',
    name: 'growth-bounds',
    tasks: [
      { name: 'Check Lemma B.3', when: 'now', active: true },
      { name: 'Tighten the abstract', when: '2h ago' },
    ],
  },
  { initials: 'TN', name: 'tensor-notes', waiting: true },
  { initials: 'SC', name: 'spin-chain' },
];

const agents = [
  { name: 'Claude', found: 'The case n = 1 is missing' },
  { name: 'GPT', found: 'One base case is not enough' },
  { name: 'Gemini', found: 'Gap confirmed, the bound holds' },
];
</script>

<template>
  <div
    class="mockup th-box"
    role="group"
    aria-label="The TeXRA desktop app checking a lemma in a sample project"
  >
    <div class="th">
      <aside class="th-rail">
        <div class="th-lights" aria-hidden="true">
          <span class="mk-term-light mk-term-light--r"></span>
          <span class="mk-term-light mk-term-light--y"></span>
          <span class="mk-term-light mk-term-light--g"></span>
        </div>
        <div class="th-nav">
          <wa-icon library="texra" name="plus"></wa-icon> New Task
        </div>
        <div class="th-nav">
          <wa-icon library="texra" name="comments"></wa-icon> Bot
        </div>
        <div class="th-label">
          Projects <span class="th-waiting">1 waiting</span>
        </div>
        <template v-for="p in projects" :key="p.name">
          <div class="th-project">
            <span class="th-initials">{{ p.initials }}</span>
            <span class="th-clip">{{ p.name }}</span>
            <span
              v-if="p.waiting"
              class="th-dot"
              title="Waiting for you"
            ></span>
          </div>
          <div
            v-for="t in p.tasks"
            :key="t.name"
            class="th-task"
            :class="{ 'th-task--on': t.active }"
          >
            <span class="th-clip">{{ t.name }}</span>
            <span class="th-when">{{ t.when }}</span>
          </div>
        </template>
      </aside>

      <div class="th-chat">
        <header class="th-head">
          <span class="th-title">Check Lemma B.3</span>
          <span class="th-activity">
            <wa-icon library="texra" name="diagram-project"></wa-icon> Activity
          </span>
        </header>
        <div class="th-log">
          <p class="th-user">
            The referee says the induction in Lemma B.3 is incomplete. Have
            three models check it independently.
          </p>
          <ul class="th-agents">
            <li v-for="a in agents" :key="a.name">
              <span class="term-ok">✓</span>
              <b>{{ a.name }}</b>
              <span class="th-clip">{{ a.found }}</span>
            </li>
          </ul>
          <button
            type="button"
            class="th-tool"
            :class="{ 'th-tool--on': view === 'diff' }"
            @click="view = 'diff'"
          >
            <wa-icon library="texra" name="wrench"></wa-icon>
            <span class="th-verb">edit_file</span> appendixB.tex
          </button>
          <button
            type="button"
            class="th-tool"
            :class="{ 'th-tool--on': view === 'lean' }"
            @click="view = 'lean'"
          >
            <wa-icon library="texra" name="wrench"></wa-icon>
            <span class="th-verb">lean_diagnostics</span> LemmaB3.lean
          </button>
          <p>
            They are right, and all three found the same gap. The step uses the
            bound at <i>n</i>&nbsp;−&nbsp;1 and <i>n</i>&nbsp;−&nbsp;2, so one
            base case is not enough.
          </p>
          <p>
            I added the missing case and checked the lemma in Lean. The bound
            <i>a</i><sub>n</sub>&nbsp;≤&nbsp;2<sup>n</sup> is unchanged.
          </p>
        </div>
        <div class="th-composer">
          <span class="th-model"
            >Opus 5.5 <wa-icon library="texra" name="chevron-down"></wa-icon
          ></span>
          <span class="th-send"
            ><wa-icon library="texra" name="arrow-up"></wa-icon
          ></span>
        </div>
      </div>

      <div class="result th-files">
        <div class="tabs">
          <button
            type="button"
            class="tab"
            :class="{ active: view === 'diff' }"
            @click="view = 'diff'"
          >
            <wa-icon
              class="t-ic t-pdf"
              library="texra"
              name="file-pdf"
            ></wa-icon
            >appendixB-diff.pdf
          </button>
          <button
            type="button"
            class="tab"
            :class="{ active: view === 'lean' }"
            @click="view = 'lean'"
          >
            <span class="t-ic t-lean">λ</span>LemmaB3.lean
          </button>
        </div>

        <div v-show="view === 'diff'" class="page">
          <p class="pg-p">
            <b>Lemma B.3.</b>&nbsp;
            <i
              >Let a<sub>0</sub> ≤ 1, a<sub>1</sub> ≤ 2 and a<sub>n</sub> =
              a<sub>n−1</sub> + a<sub>n−2</sub> for n ≥ 2. Then a<sub>n</sub> ≤
              2<sup>n</sup> for all n ≥ 0.</i
            >
          </p>
          <p class="pg-p">
            <i>Proof.</i> By <ins>strong</ins> induction on n. The
            <del>case n = 0 is</del
            ><ins>cases n = 0 and n = 1 are</ins> immediate. For n ≥ 2,
            <ins>the bound at n − 1 and n − 2 gives</ins>
          </p>
          <p class="pg-p th-eq">
            a<sub>n</sub> ≤ 2<sup>n−1</sup> + 2<sup>n−2</sup> ≤ 2<sup>n</sup>. ∎
          </p>
        </div>

        <div v-show="view === 'lean'" class="term term-lean">
          <pre class="ln"><span
          v-for="(part, i) in proof"
          :key="i"
          :class="{ kw: i % 2 === 1 }"
          >{{ part }}</span></pre>
          <div class="term-note">
            <span class="term-ok">✓ No diagnostics</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.th-box {
  container-type: inline-size;
}
.th {
  display: grid;
  grid-template-columns: 13rem minmax(0, 1fr) minmax(0, 1.15fr);
  min-height: var(--mk-size-470);
  overflow: hidden;
  text-align: left;
  font-size: var(--mk-fs-84);
  line-height: 1.55;
  color: var(--mk-text-dim);
  background: var(--mk-bg);
  border: 1px solid var(--mk-border-strong);
  border-radius: var(--mk-radius-window);
  box-shadow: var(--mk-shadow-window);
}
.th p {
  margin: 0;
  font-size: inherit;
  line-height: inherit;
  color: inherit;
}
.th-clip {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Project rail */
.th-rail {
  padding: var(--mk-space-14) var(--mk-space-10);
  background: var(--mk-bg-soft);
  border-right: 1px solid var(--mk-border);
}
.th-lights {
  display: flex;
  gap: var(--mk-space-6);
  padding: 0 var(--mk-space-6) var(--mk-space-14);
}
.th-nav,
.th-project,
.th-task {
  display: flex;
  align-items: center;
  gap: var(--mk-space-8);
  padding: var(--mk-space-5) var(--mk-space-6);
  border-radius: var(--mk-radius-lg);
}
.th-label {
  display: flex;
  justify-content: space-between;
  padding: var(--mk-space-16) var(--mk-space-6) var(--mk-space-4);
  font-size: var(--mk-fs-74);
  color: var(--mk-text-faint);
}
.th-waiting {
  color: var(--mk-del-text);
}
.th-project {
  font-weight: 600;
  color: var(--mk-text);
}
.th-initials {
  padding: 0 var(--mk-space-5);
  font-size: var(--mk-fs-68);
  color: var(--mk-accent);
  background: color-mix(in srgb, var(--mk-accent) 14%, transparent);
  border-radius: var(--mk-radius);
}
.th-dot {
  width: var(--mk-space-7);
  height: var(--mk-space-7);
  margin-left: auto;
  background: var(--mk-del-text);
  border-radius: 50%;
}
.th-task {
  justify-content: space-between;
  margin-left: var(--mk-space-18);
  font-size: var(--mk-fs-78);
}
.th-task--on {
  color: var(--mk-text);
  background: var(--mk-bg-raised);
}
.th-when {
  flex-shrink: 0;
  font-size: var(--mk-fs-70);
  color: var(--mk-text-faint);
}

/* Conversation */
.th-chat {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: var(--mk-space-14) var(--mk-space-18);
}
.th-head {
  display: flex;
  justify-content: space-between;
  gap: var(--mk-space-12);
  padding-bottom: var(--mk-space-16);
}
.th-title {
  font-weight: 600;
  color: var(--mk-text);
}
.th-activity {
  display: inline-flex;
  align-items: center;
  gap: var(--mk-space-6);
  font-size: var(--mk-fs-78);
}
.th-log {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--mk-space-10);
}
.th-log .th-user {
  align-self: flex-end;
  max-width: 88%;
  margin-bottom: var(--mk-space-6);
  padding: var(--mk-space-9) var(--mk-space-12);
  color: var(--mk-text);
  background: var(--mk-bg-soft);
  border-radius: var(--mk-radius-2xl);
}
.th-agents {
  align-self: stretch;
  margin: 0;
  padding: 0;
  list-style: none;
}
.th-agents li {
  display: grid;
  grid-template-columns: auto 3.75rem minmax(0, 1fr);
  gap: var(--mk-space-8);
  margin: 0;
  padding: var(--mk-space-2) 0;
}
.th-agents b {
  font-weight: 600;
  color: var(--mk-text);
}
.th-tool {
  display: inline-flex;
  align-items: center;
  gap: var(--mk-space-7);
  margin-left: calc(-1 * var(--mk-space-7));
  padding: var(--mk-space-3) var(--mk-space-7);
  font: inherit;
  color: var(--mk-text);
  cursor: pointer;
  background: none;
  border: 0;
  border-radius: var(--mk-radius-lg);
}
.th-tool:hover,
.th-tool--on {
  background: var(--mk-hover-bg);
}
.th-tool:focus-visible {
  outline: 2px solid var(--mk-accent);
}
.th-tool wa-icon,
.th-verb {
  color: var(--mk-text-faint);
}
.th-composer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: var(--mk-space-20);
  padding: var(--mk-space-10) var(--mk-space-10) var(--mk-space-10)
    var(--mk-space-14);
  color: var(--mk-text-faint);
  border: 1px solid var(--mk-border-soft);
  border-radius: var(--mk-radius-2xl);
}
.th-model {
  display: inline-flex;
  align-items: center;
  gap: var(--mk-space-6);
  color: var(--mk-text-dim);
}
.th-send {
  display: inline-flex;
  padding: var(--mk-space-7);
  color: var(--mk-bg);
  background: var(--mk-accent);
  border-radius: var(--mk-radius-lg);
}

/* Files */
.th-files {
  border-left: 1px solid var(--mk-border);
}
.th .page .pg-p {
  margin-bottom: var(--mk-space-0-7rem);
  font-size: var(--mk-fs-90);
  line-height: 1.65;
  color: #1a1a1a;
}
.th .page .th-eq {
  text-align: center;
}
.th .term {
  font-size: var(--mk-fs-74);
}
.th .term pre {
  margin: 0;
  font: inherit;
}

/* The guide column has no room for the rail; a phone stacks the panes. */
@container (max-width: 860px) {
  .th {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  }
  .th-rail {
    display: none;
  }
}
@container (max-width: 560px) {
  .th {
    grid-template-columns: minmax(0, 1fr);
  }
  .th-files {
    border-top: 1px solid var(--mk-border);
    border-left: 0;
  }
}
</style>
