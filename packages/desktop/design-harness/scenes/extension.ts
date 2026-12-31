// Extension scenes: the real `<progress-app>` shell over folded SessionViews
// and a Surface, never hand-built stream fixtures. Screenshots of these are
// the verification for the extension boards (Real-ExtensionNew, -Session,
// -Drawer, -Wide, -Tools, -Proposal, -Inline).
import { HashMap, Schema } from 'effect';
import { html, type TemplateResult } from 'lit';

import { ReasoningEffort as E } from '@texra-ai/llm';

import {
  runViewOf,
  transcriptOf,
  MESSAGE_TYPES,
  RunIdSchema,
  type ApprovalGrants,
  type FinishedToolResult,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import {
  buildScenario,
  emptyView,
  CHILD,
  fanOutView,
  viewOf,
  GRANDCHILD,
  local,
  Log,
  ALL_RUNS,
  PROCESS,
  ROOT,
  subscribe,
  T,
  tail,
  withInterruptedChild,
  withoutApproval,
  withProposal,
  withWaitingGrandchild,
} from '@test/shared/session/fanOutScenario';
import {
  emptyHostSnapshot,
  projectName,
  type FoundProject,
  type HostSnapshot,
  type MissingTool,
} from '@texra/shared/session/hostSnapshot';
import {
  applySurfaceAction,
  emptySurface,
  type Surface,
  type SurfaceAction,
} from '@texra/shared/session/surface';

// ── the host snapshot: one project, the catalogs the composer and sheet read ──

const PROJECT_KEY = '/paper';

/** A run that skips no approval, its own or inherited. */
const NO_GRANTS: ApprovalGrants = Object.freeze({
  own: Object.freeze({}),
});

function host(): HostSnapshot {
  return {
    ...emptyHostSnapshot({ name: 'LDT-Lean-Paper' }),
    hasEditor: true,
    // The file tools' icons, as their plugin names them.
    tools: {
      icons: {
        bash: 'terminal',
        read_file: 'file',
        edit_file: 'pencil',
        grep: 'magnifying-glass',
      },
      terminalOutput: [],
    },
    modelOptions: [
      {
        value: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash',
        hint: 'Fast first response — good for quick replies',
        context: '1M',
        cost: '$0.30/$2.50',
        availability: 'provider-key',
      },
      {
        value: 'gpt-5.6',
        label: 'GPT 5.6',
        hint: 'Strong general model for long, multi-step work.',
        context: '400K',
        cost: '$1.25/$10.00',
        efforts: {
          levels: [E.LOW, E.MEDIUM, E.HIGH],
          sent: E.MEDIUM,
        },
        availability: 'provider-key',
      },
      {
        value: 'claude-sonnet-5-6',
        label: 'Sonnet 5.6',
        hint: 'Balanced model for writing, proofs and code.',
        context: '1M',
        cost: '$3.00/$15.00',
        efforts: {
          levels: [E.LOW, E.MEDIUM, E.HIGH, E.XHIGH, E.MAX],
          sent: E.HIGH,
        },
        availability: 'provider-key',
      },
      {
        value: 'claude-opus-5-6',
        label: 'Opus 5.6',
        availability: 'missing-key',
        unavailableReason:
          'Missing API key for Anthropic. Add one in the settings or set ANTHROPIC_API_KEY.',
      },
    ],
    workspaceRoots: [{ value: '/paper', label: 'ldt-lean' }],
  };
}

// ── the surface: the launch selections and a draft, then the scene's action ──

function surface(view: SessionView, ...actions: SurfaceAction[]): Surface {
  const base: SurfaceAction[] = [
    {
      kind: 'launch',
      patch: {
        inputFiles: ['main.tex'],
        contextFiles: ['library.bib'],
        model: 'gemini-3.8-flash',
      },
    },
    { kind: 'expand', runId: ROOT, expanded: true },
    {
      kind: 'draft',
      runId: CHILD,
      patch: { text: 'Check appendix B before the Palomar claim' },
    },
  ];
  return [...base, ...actions].reduce(
    applySurfaceAction,
    emptySurface(PROJECT_KEY),
  );
}

// ── frames ──────────────────────────────────────────────────────────────

/** The view with two run grants on the child: the header's read-only chips. */
function withChildGrants(view: SessionView): SessionView {
  const child = runViewOf(view.listing, CHILD);
  if (!child) return view;
  return {
    ...view,
    listing: {
      ...view.listing,
      runs: HashMap.set(view.listing.runs, CHILD, {
        ...child,
        grants: { own: { toolEdit: 'on', bash: 'on' } },
      }),
    },
  };
}

function sidebar(
  view: SessionView,
  surfaceRecord: Surface,
  hostRecord = host(),
): TemplateResult {
  return html`<div class="h-ext" id="frame">
    <div class="h-vscode-strip">
      <span>New Agent</span><span class="active">TeXRA</span
      ><span>Terminal</span>
    </div>
    <progress-app
      .view=${view}
      .surface=${surfaceRecord}
      .host=${hostRecord}
    ></progress-app>
  </div>`;
}

/** A first open: no sessions yet, the host's notices as the funnel and
 *  the folder leave them. */
const GHOSTSCRIPT: MissingTool = {
  labels: ['gs'],
};
const IMAGE_TOOLS: MissingTool = {
  labels: ['GraphicsMagick', 'ImageMagick'],
};

function firstRun(
  onboarding: HostSnapshot['onboarding'],
  missingTools: MissingTool[] = [GHOSTSCRIPT],
): TemplateResult {
  const view = emptyView();
  return sidebar(
    view,
    surface(view, { kind: 'selectNew' }),
    firstRunHost(onboarding, missingTools),
  );
}

/** The providers a first run finds: with a model ready, a ChatGPT
 *  subscription and an Anthropic key; without, none. */
const SETUP_MODELS: HostSnapshot['setup']['models'] = [
  {
    provider: 'openai',
    label: 'OpenAI',
    availability: 'subscription-access',
    usageRoute: 'chatgpt-subscription',
  },
  { provider: 'anthropic', label: 'Anthropic', availability: 'provider-key' },
];

const CLI_AGENTS: HostSnapshot['cliAgents'] = [
  { id: 'codex', name: 'Codex', detail: '', enabled: true },
  { id: 'claude-code', name: 'Claude Code', detail: '', enabled: false },
  {
    id: 'antigravity',
    name: 'Antigravity',
    detail: '',
    enabled: false,
  },
];

function firstRunHost(
  onboarding: HostSnapshot['onboarding'],
  missingTools: MissingTool[] = [GHOSTSCRIPT],
): HostSnapshot {
  const base = host();
  return {
    ...base,
    onboarding,
    cliAgents: CLI_AGENTS,
    setup:
      onboarding === 'needs-credential'
        ? { models: [], ready: false, signedIn: [] }
        : { models: SETUP_MODELS, ready: true, signedIn: [] },
    banners: {
      ...base.banners,
      dependency: missingTools,
      gettingStarted: true,
    },
  };
}

/** Folders as another agent's history names them. */
const found = (
  path: string,
  sessions: number,
  daysAgo: number,
  sources: FoundProject['sources'],
): FoundProject => ({
  path,
  name: projectName(path),
  sources,
  sessions,
  lastActiveMs: Date.now() - daysAgo * 86_400_000,
  suggested: sessions >= 3 && daysAgo <= 30,
});
const FOUND_PROJECTS: FoundProject[] = [
  found('/Users/ada/papers/tensor-network-bounds', 41, 1, [
    'claude-code',
    'codex',
  ]),
  found('/Users/ada/papers/lattice-gauge-notes', 12, 6, ['codex', 'orca']),
  found('/Users/ada/code/dmrg-sweeps', 7, 21, ['claude-code']),
  found('/Users/ada/teaching/qft-problem-sets', 2, 40, ['codex']),
  found('/Users/ada/papers/archive/2024-entanglement-review', 9, 125, [
    'claude-code',
  ]),
];

/** A first run as the desktop reports it: no setup notices, and the folders
 *  it can open. */
function desktopFirstRunHost(
  onboarding: HostSnapshot['onboarding'],
  foundProjects: HostSnapshot['foundProjects'],
): HostSnapshot {
  const base = firstRunHost(onboarding, []);
  return {
    ...base,
    foundProjects,
    banners: { ...base.banners, dependency: null, gettingStarted: false },
  };
}

/** The desktop's center column on a first run, with what the welcome page
 *  offers to open. */
function desktopWelcome(
  onboarding: HostSnapshot['onboarding'],
  foundProjects: HostSnapshot['foundProjects'],
): TemplateResult {
  const view = emptyView();
  return html`<div class="h-ext h-ext-wide" id="frame">
    <progress-app
      .view=${view}
      .surface=${surface(view, { kind: 'selectNew' })}
      .host=${desktopFirstRunHost(onboarding, foundProjects)}
      placement="embedded"
    ></progress-app>
  </div>`;
}

/** The desktop app's center column: the same element, its own chrome
 *  (rail, header) drawn by the desktop shell around it. */
function desktopColumn(
  view: SessionView,
  surfaceRecord: Surface,
): TemplateResult {
  return html`<div class="h-ext h-ext-wide" id="frame">
    <progress-app
      .view=${view}
      .surface=${surfaceRecord}
      .host=${host()}
      placement="embedded"
    ></progress-app>
  </div>`;
}

function editorTab(view: SessionView, surfaceRecord: Surface): TemplateResult {
  return html`<div class="h-ext h-ext-wide" id="frame">
    <div class="h-vscode-strip">
      <span>TeXRA Settings</span><span class="active">TeXRA Tasks</span>
    </div>
    <progress-app
      .view=${view}
      .surface=${surfaceRecord}
      .host=${host()}
      placement="editor"
    ></progress-app>
  </div>`;
}

/** Two tasks a TeXRA that has since closed left mid-turn, by title: the
 *  first with two agents (one done), the second's agent from a plugin that
 *  is off now. What the task list's interrupted group shows. */
const runId = Schema.decodeUnknownSync(RunIdSchema);
const REVIEW_TASK = runId('a1a1a1a1a1a1');
const ABSTRACT_TASK = runId('a2a2a2a2a2a2');
function interruptedTasksView(): SessionView {
  const log = new Log();
  const tasks = [
    [REVIEW_TASK, 'Review and fix chapter 2', T.root],
    [ABSTRACT_TASK, 'Polish abstract', T.child],
  ] as const;
  for (const [id, title, at] of tasks) {
    log.emit(id, at, {
      type: 'run.start',
      maxCostUsd: null,
      identity: { kind: 'agent', agent: 'assistant' },
      parent: null,
      provenance: null,
      takesFollowUps: true,
      grants: NO_GRANTS,
    });
    log.emit(id, at, { type: 'run.activate' });
    log.emit(id, at + 1, {
      type: 'run.description',
      description: title,
      by: 'model',
    });
  }
  const finished = runId('a3a3a3a3a3a3');
  const referees = [finished, runId('a4a4a4a4a4a4')];
  for (const [index, id] of referees.entries()) {
    log.emit(id, T.childProgress, {
      type: 'run.start',
      maxCostUsd: null,
      identity: { kind: 'agent', agent: `referee-${index + 1}` },
      parent: log.parent(REVIEW_TASK),
      provenance: null,
      takesFollowUps: true,
      grants: NO_GRANTS,
    });
    log.emit(id, T.childProgress, { type: 'run.activate' });
  }
  log.emit(finished, T.grandchildDone, {
    type: 'run.end',
    outcome: 'completed',
  });
  return viewOf([
    ...log.events.map(tail),
    log.drained(),
    // Nothing runs here: every unended run reads as interrupted.
    local([]),
  ]);
}

/** A finished conversation of two turns, and a fork of it at the end of
 *  its first turn, which this window holds, waiting for a message. */
const FORK_SOURCE = runId('f1f1f1f1f1f1');
const FORK = runId('f2f2f2f2f2f2');
function forkView(): SessionView {
  const log = new Log();
  const start = (
    id: typeof FORK,
    at: number,
    provenance: null | {
      from: { id: typeof FORK; uid: string };
      at: number;
    },
  ) => {
    log.emit(id, at, {
      type: 'run.start',
      maxCostUsd: null,
      identity: { kind: 'agent', agent: 'assistant' },
      parent: null,
      provenance,
      takesFollowUps: true,
      grants: NO_GRANTS,
    });
    log.emit(id, at, { type: 'run.activate' });
  };
  const say = (id: typeof FORK, at: number, text: string) =>
    log.emit(id, at, {
      type: 'log',
      level: 'info',
      messageType: MESSAGE_TYPES.USER_MESSAGE,
      message: text,
    });
  const answer = (id: typeof FORK, at: number, text: string) =>
    log.emit(id, at, {
      type: 'log',
      level: 'info',
      messageType: MESSAGE_TYPES.MODEL_RESPONSE,
      message: text,
    });
  const park = (id: typeof FORK, at: number, turn: number) =>
    log.emit(id, at, {
      type: 'run.position',
      payload: { at: 'waiting', turn },
    });
  start(FORK_SOURCE, T.root, null);
  log.emit(FORK_SOURCE, T.root, {
    type: 'run.description',
    description: 'Polish abstract',
    by: 'user',
  });
  say(FORK_SOURCE, T.root, 'Tighten the abstract to 150 words.');
  answer(FORK_SOURCE, T.root + 30_000, 'Done: the abstract is now 148 words.');
  const firstPark = park(FORK_SOURCE, T.root + 31_000, 1);
  say(FORK_SOURCE, T.child, 'Now make it sound less formal.');
  answer(FORK_SOURCE, T.child + 20_000, 'Rewritten in a plainer voice.');
  park(FORK_SOURCE, T.child + 21_000, 2);
  log.emit(FORK_SOURCE, T.child + 22_000, {
    type: 'run.end',
    outcome: 'completed',
  });
  start(FORK, T.childDone, {
    from: { id: FORK_SOURCE, uid: log.parent(FORK_SOURCE).uid },
    at: firstPark.seq,
  });
  log.emit(FORK, T.childDone, {
    type: 'run.description',
    description: 'Polish abstract',
    by: 'user',
  });
  park(FORK, T.childDone + 1, 1);
  return viewOf([
    subscribe(FORK_SOURCE, FORK),
    ...log.events.map(tail),
    log.drained(),
    local(ALL_RUNS),
  ]);
}

/** One conversation of two turns with the rows a real one has: thinking,
 *  file and shell calls (one open), and a Markdown answer. */
const TALK = runId('e1e1e1e1e1e1');
function conversationView({ waiting = false } = {}): SessionView {
  const log = new Log();
  log.emit(TALK, T.root, {
    type: 'run.start',
    maxCostUsd: null,
    identity: { kind: 'agent', agent: 'assistant' },
    parent: null,
    provenance: null,
    takesFollowUps: true,
    grants: NO_GRANTS,
  });
  log.emit(TALK, T.root, { type: 'run.activate' });
  log.emit(TALK, T.root, {
    type: 'run.config',
    config: {
      label: 'assistant',
      model: 'claude-sonnet-5-6',
      assignment: '',
      workingDirectory: '/paper',
      program: null,
      inputFiles: [],
    },
  });
  log.emit(TALK, T.root, {
    type: 'run.description',
    description: 'Check Lemma B.3',
    by: 'user',
  });
  const line = (
    at: number,
    messageType:
      | typeof MESSAGE_TYPES.USER_MESSAGE
      | typeof MESSAGE_TYPES.MODEL_RESPONSE
      | typeof MESSAGE_TYPES.THINKING,
    message: string,
  ) => log.emit(TALK, at, { type: 'log', level: 'info', messageType, message });
  let call = 0;
  const tool = (
    at: number,
    toolName: string,
    input: Record<string, string>,
    output?: string,
    edits?: Extract<FinishedToolResult, { status: 'executed' }>['edits'],
  ) => {
    const logId = `talk-${(call += 1)}`;
    log.emit(TALK, at, { type: 'tool.start', logId, toolName, input });
    if (output !== undefined)
      log.emit(TALK, at + 900, {
        type: 'tool.end',
        logId,
        status: 'completed',
        result: { status: 'executed', output, ...(edits && { edits }) },
      });
  };
  let at = T.root;
  const next = (ms: number) => (at += ms);
  line(
    next(0),
    MESSAGE_TYPES.USER_MESSAGE,
    'Lemma B.3 claims the bound holds for all n. Check the proof in appendixB.tex and fix it if the induction step is wrong.',
  );
  line(
    next(2_000),
    MESSAGE_TYPES.THINKING,
    'The induction step uses the hypothesis at n-1 and n-2, so two base cases are needed.',
  );
  tool(
    next(1_000),
    'read_file',
    { path: 'appendixB.tex' },
    '\\begin{lemma}\n…',
  );
  tool(
    next(2_000),
    'grep',
    { pattern: 'lem:bound', path: '.' },
    'appendixB.tex:41\nmain.tex:212\nmain.tex:377',
  );
  tool(
    next(2_000),
    'edit_file',
    {
      path: 'appendixB.tex',
      old_str: 'The case $n = 1$ is immediate.',
      new_str: 'The cases $n = 1$ and $n = 2$ are immediate.',
    },
    'Edited appendixB.tex',
    [
      {
        path: 'appendixB.tex',
        lineChanges: { added: 1, removed: 1 },
        startLine: 43,
        hunks: [
          {
            oldStart: 41,
            oldLines: 5,
            newStart: 41,
            newLines: 5,
            lines: [
              ' \\begin{proof}',
              ' We argue by induction on $n$.',
              '-The case $n = 1$ is immediate.',
              '+The cases $n = 1$ and $n = 2$ are immediate.',
              ' Suppose the bound holds below $n$.',
              ' \\end{proof}',
            ],
          },
        ],
      },
    ],
  );
  // A second edit in the same turn: the turn then names the files it changed.
  tool(
    next(1_000),
    'edit_file',
    {
      path: 'main.tex',
      old_str: 'by Lemma~\\ref{lem:bound} with $n = 1$',
      new_str: 'by Lemma~\\ref{lem:bound} with $n \\le 2$',
    },
    'Edited main.tex',
    [
      {
        path: 'main.tex',
        lineChanges: { added: 1, removed: 1 },
        startLine: 212,
        hunks: [
          {
            oldStart: 212,
            oldLines: 1,
            newStart: 212,
            newLines: 1,
            lines: [
              '-by Lemma~\\ref{lem:bound} with $n = 1$',
              '+by Lemma~\\ref{lem:bound} with $n \\le 2$',
            ],
          },
        ],
      },
    ],
  );
  tool(
    next(3_000),
    'bash',
    { command: 'latexmk -pdf main.tex' },
    'Latexmk: All targets (main.pdf) are up-to-date',
  );
  line(
    next(4_000),
    MESSAGE_TYPES.MODEL_RESPONSE,
    [
      'The induction step was right, but the proof only checked one base case.',
      '',
      '- The step uses the hypothesis at $n-1$ **and** $n-2$, so it needs both $n = 1$ and $n = 2$.',
      '- I added the second base case in `appendixB.tex`; the bound $a_n \\le 2^{n}$ is unchanged.',
      '',
      '```latex',
      'The cases $n = 1$ and $n = 2$ are immediate.',
      '```',
      '',
      'The paper compiles and the three references to the lemma still resolve.',
    ].join('\n'),
  );
  log.emit(TALK, next(1_000), {
    type: 'run.position',
    payload: { at: 'waiting', turn: 1 },
  });
  log.emit(TALK, next(1_000), {
    type: 'followup.suggested',
    messages: [
      'Check the other induction proofs for the same gap',
      'Show me the two base cases written out in full',
      'Mention the second base case in the proof sketch of Section 2, so that a reader who skips the appendix still sees why it is needed',
    ],
  });
  const waits = log.events.length;
  line(
    next(60_000),
    MESSAGE_TYPES.USER_MESSAGE,
    'Good. Does Theorem 4 still follow?',
  );
  log.emit(TALK, next(1_000), {
    type: 'run.position',
    payload: { at: 'turn.begin', turn: 2 },
  });
  tool(
    next(1_000),
    'read_file',
    { path: 'main.tex' },
    '\\section{Main result}\n…',
  );
  tool(next(2_000), 'bash', { command: 'lake build LDT.Theorem4' });
  return viewOf([
    subscribe(TALK),
    ...log.events.slice(0, waiting ? waits : undefined).map(tail),
    log.drained(waiting ? waits : undefined),
    local([TALK]),
  ]);
}

/** A long answer with every block a report uses: the four heading levels,
 *  prose, nested lists, a quote, code, a table and display math. */
const REPORT = [
  '# Referee report on Appendix B',
  '',
  'The main theorem holds, but two steps of the proof lean on a bound that the paper states only for even $n$. Neither gap changes the result; both need a sentence.',
  '',
  '## What I checked',
  '',
  'I read the induction in Lemma B.3 against the definition of $a_n$ in Section 2, then rebuilt the paper and followed each of the three places that cite the lemma to see which form of the bound they use.',
  '',
  '- The induction uses the hypothesis at $n-1$ **and** $n-2$, so it needs both base cases; the text checks only the first, and a reader who starts at the appendix has no way to see why the second is needed.',
  '- `appendixB.tex` and `main.tex` number the lemma differently.',
  '  - The label `lem:bound` is defined twice, and LaTeX keeps the later one without an error.',
  '',
  '### The missing base case',
  '',
  'For $n = 2$ the claim is $a_2 \\le 4$, which follows from the recursion:',
  '',
  '$$a_{n} = a_{n-1} + a_{n-2} \\le 2^{n-1} + 2^{n-2} < 2^{n}.$$',
  '',
  '#### A note on constants',
  '',
  'The constant 2 is not sharp. The golden ratio gives the best one, and the proof is the same word for word.',
  '',
  '> We only need exponential growth, so we do not optimize the base.',
  '',
  '## How the bound compares with the values the script computed for small cases',
  '',
  '| $n$ | $a_n$ | $2^n$ | Ratio |',
  '| --- | ---: | ---: | ---: |',
  '| 2 | 2 | 4 | 0.500 |',
  '| 8 | 34 | 256 | 0.133 |',
  '| 16 | 1597 | 65536 | 0.024 |',
  '',
  '```latex',
  '\\begin{lemma}\\label{lem:bound}',
  '  For all $n \\ge 1$ we have $a_n \\le 2^{n}$.',
  '\\end{lemma}',
  '```',
].join('\n');
const REPORT_RUN = runId('e2e2e2e2e2e2');
function reportView(): SessionView {
  const log = new Log();
  log.emit(REPORT_RUN, T.root, {
    type: 'run.start',
    maxCostUsd: null,
    identity: { kind: 'agent', agent: 'assistant' },
    parent: null,
    provenance: null,
    takesFollowUps: true,
    grants: NO_GRANTS,
  });
  log.emit(REPORT_RUN, T.root, { type: 'run.activate' });
  log.emit(REPORT_RUN, T.root, {
    type: 'run.description',
    description: 'Referee Appendix B',
    by: 'user',
  });
  log.emit(REPORT_RUN, T.root, {
    type: 'log',
    level: 'info',
    messageType: MESSAGE_TYPES.MODEL_RESPONSE,
    message: REPORT,
  });
  log.emit(REPORT_RUN, T.root + 1_000, {
    type: 'run.position',
    payload: { at: 'waiting', turn: 1 },
  });
  return viewOf([
    subscribe(REPORT_RUN),
    ...log.events.map(tail),
    log.drained(),
    local([REPORT_RUN]),
  ]);
}

// ── scenes ──────────────────────────────────────────────────────────────

export const extensionScenes: Record<string, () => TemplateResult> = {
  // Real-ExtensionNew: the empty state with an Active now strip.
  'ext-new': () => {
    const view = fanOutView();
    return sidebar(view, surface(view, { kind: 'selectNew' }));
  },
  // First open with a model ready: the welcome page lists it and starts
  // setup.
  'ext-first-run': () => firstRun('setup'),
  // Setup done, still no .tex in the folder: the project starter.
  'ext-no-tex': () => firstRun('done', [GHOSTSCRIPT, IMAGE_TOOLS]),
  // First open without a credential: the welcome page's ways to connect.
  'ext-no-credential': () => firstRun('needs-credential'),
  // The desktop's first run: the page also offers the folders other
  // agents' history names, read once asked for.
  'desktop-welcome': () => desktopWelcome('setup', { status: 'idle' }),
  'desktop-welcome-projects': () =>
    desktopWelcome('setup', {
      status: 'read',
      projects: FOUND_PROJECTS,
      unavailable: [],
    }),
  'desktop-welcome-no-credential': () =>
    desktopWelcome('needs-credential', { status: 'idle' }),
  // A credential that worked stopped working: the banner, not the card.
  'ext-credential-lost': () => {
    const view = emptyView();
    const base = host();
    return sidebar(view, surface(view, { kind: 'selectNew' }), {
      ...base,
      banners: { ...base.banners, apiKey: true },
    });
  },
  // The desktop placement of the same shell, inside a run.
  'desktop-placement': () => {
    const view = fanOutView();
    return desktopColumn(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // A conversation with the rows a real one has, in the desktop's column.
  'desktop-conversation': () => {
    const view = conversationView();
    return desktopColumn(view, surface(view, { kind: 'select', runId: TALK }));
  },
  // A long answer, in the desktop's column and in a sidebar: the scene to
  // judge a change of type or spacing by.
  'desktop-report': () => {
    const view = reportView();
    return html`<style>
        .h-ext {
          height: 1500px;
        }
      </style>
      ${desktopColumn(view, surface(view, { kind: 'select', runId: REPORT_RUN }))}`;
  },
  'ext-report': () => {
    const view = reportView();
    return html`<style>
        .h-ext {
          height: 1500px;
        }
      </style>
      ${sidebar(view, surface(view, { kind: 'select', runId: REPORT_RUN }))}`;
  },
  // The same conversation before the second message: what to send next.
  'desktop-suggestions': () => {
    const view = conversationView({ waiting: true });
    return desktopColumn(view, surface(view, { kind: 'select', runId: TALK }));
  },
  'ext-suggestions': () => {
    const view = conversationView({ waiting: true });
    return sidebar(view, surface(view, { kind: 'select', runId: TALK }));
  },
  // The same conversation with its finished turn's work opened, and the
  // calls inside it opened to their own lines.
  'desktop-conversation-open': () => {
    const view = conversationView();
    const rows = transcriptOf(view, TALK)?.rows ?? [];
    const first = (kind: string) => rows.find((row) => row.kind === kind)?.id;
    return desktopColumn(
      view,
      surface(
        view,
        { kind: 'select', runId: TALK },
        ...[`work:${first('user')}`, `tools:${first('thinking')}`].map(
          (key): SurfaceAction => ({
            kind: 'group',
            runId: TALK,
            key,
            expanded: true,
          }),
        ),
      ),
    );
  },
  // Two run grants on: the header's read-only chips, each revocable.
  'ext-auto-approve': () => {
    const view = withChildGrants(fanOutView());
    return sidebar(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // The same grants in the desktop's wide column.
  'desktop-auto-approve': () => {
    const view = withChildGrants(fanOutView());
    return desktopColumn(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // Real-ExtensionSession: inside the child, with the ancestor path (its
  // workflow parent takes no replies, so no goes-to line).
  'ext-session': () => {
    const view = fanOutView();
    return sidebar(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // ExtE-Tree: the drawer with the root collapsed under its rollup pill,
  // nothing pending to force the path open (the surface says collapsed).
  'ext-tree': () => {
    const view = withoutApproval();
    return sidebar(
      view,
      surface(
        view,
        { kind: 'expand', runId: ROOT, expanded: false },
        { kind: 'select', runId: ROOT },
        { kind: 'drawer', open: true },
      ),
    );
  },
  // ExtE-Tree: a waiting grandchild forces the path open and badges it.
  'ext-waiting-grandchild': () => {
    const view = withWaitingGrandchild();
    return sidebar(
      view,
      surface(
        view,
        { kind: 'expand', runId: ROOT, expanded: false },
        { kind: 'select', runId: GRANDCHILD },
        { kind: 'drawer', open: true },
      ),
    );
  },
  // ExtE-Tree: an interrupted child, its path forced open, Resume on the
  // row.
  'ext-interrupted': () => {
    const view = withInterruptedChild();
    return sidebar(
      view,
      surface(
        view,
        { kind: 'expand', runId: ROOT, expanded: false },
        { kind: 'select', runId: CHILD },
        { kind: 'drawer', open: true },
      ),
    );
  },
  // Coming back to a finished session: the child has completed, so where
  // its composer stood the dock says so and offers the way forward.
  'ext-finished': () => {
    const view = viewOf([...buildScenario().events, local(ALL_RUNS)]);
    return sidebar(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // The same, on the finished workflow root: the board, then the dock.
  'ext-finished-workflow': () => {
    const view = viewOf([...buildScenario().events, local(ALL_RUNS)]);
    return sidebar(view, surface(view, { kind: 'select', runId: ROOT }));
  },
  // An interrupted child with the drawer shut: the dock's Resume.
  'ext-interrupted-run': () => {
    const view = withInterruptedChild();
    return sidebar(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // Opening after a crash: the sidebar lists the interrupted tasks under
  // their group; nothing resumes on its own.
  'ext-interrupted-open': () => {
    const view = interruptedTasksView();
    return sidebar(view, surface(view, { kind: 'selectNew' }));
  },
  // An interrupted task itself: its ended line, with the one Resume.
  'ext-interrupted-blocked': () => {
    const view = interruptedTasksView();
    return sidebar(
      view,
      surface(view, { kind: 'select', runId: ABSTRACT_TASK }),
    );
  },
  // The desktop's project column at open, over the same tasks.
  'desktop-interrupted-open': () => {
    const view = interruptedTasksView();
    return desktopColumn(view, surface(view, { kind: 'selectNew' }));
  },
  // A fork waiting for its first message: where it came from, its header
  // link back, and the composer.
  'ext-forked': () => {
    const view = forkView();
    return sidebar(view, surface(view, { kind: 'select', runId: FORK }));
  },
  // The fork's source, finished: Fork on its ended line, and its user
  // messages' Fork from here (on hover).
  'ext-fork-source': () => {
    const view = forkView();
    return sidebar(view, surface(view, { kind: 'select', runId: FORK_SOURCE }));
  },
  // Real-ExtensionDrawer: the Sessions drawer over the same conversation.
  'ext-drawer': () => {
    const view = fanOutView();
    return sidebar(
      view,
      surface(
        view,
        { kind: 'select', runId: CHILD },
        { kind: 'drawer', open: true },
      ),
    );
  },
  // Real-ExtensionWide: the editor tab at 1100px, the list docked.
  'ext-wide': () => {
    const view = fanOutView();
    return editorTab(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // Real-ExtensionProposal: the script's agent request on the root.
  'ext-proposal': () => {
    const view = withProposal();
    return sidebar(view, surface(view, { kind: 'select', runId: ROOT }));
  },
  // A proposed `annotate` program on the child, in place of its bash request:
  // the card's model menu over the host's models.
  'ext-proposal-pickers': () => {
    const view = viewOf([
      ...buildScenario().pending,
      local(ALL_RUNS, [
        {
          runId: CHILD,
          requestId: 'req-task',
          payload: {
            kind: 'proposal',
            data: {
              task: true,
              label: 'annotate',
              system: '',
              tools: [],
              model: 'gemini-3.8-flash',
              instruction: 'Referee the argument of Section 2.',
              inputFiles: ['/paper/section2.tex'],
              contextFiles: [],
              mediaFiles: [],
            },
          },
          answeredBy: 'all',
        },
      ]),
    ]);
    return sidebar(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // Real-ExtensionInline: the dispatch card inside the child that fanned
  // out (the root is a background script, whose calls its stage lists).
  'ext-inline': () => {
    const view = fanOutView();
    return sidebar(view, surface(view, { kind: 'select', runId: CHILD }));
  },
  // The running script on its root: the card's one agent at work.
  'ext-script-running': () => {
    const view = withoutApproval();
    return sidebar(view, surface(view, { kind: 'select', runId: ROOT }));
  },
  // The finished script with priced turns on the root, its agent and that
  // agent's own agent: the card and the footer read the tree total.
  'ext-cost': () => {
    const { log, events } = buildScenario();
    const priced = (
      [
        [ROOT, 0.12],
        [CHILD, 0.21],
        [GRANDCHILD, 0.51],
      ] as const
    ).map(([id, cost]) =>
      tail(
        log.emit(id, T.rootDone, {
          type: 'usage',
          usage: { inputTokens: 12_000, outputTokens: 900, cost },
        }),
      ),
    );
    const view = viewOf([...events, ...priced, local(ALL_RUNS)]);
    return sidebar(view, surface(view, { kind: 'select', runId: ROOT }));
  },
  // The background process stream: its command strip over its raw output.
  'ext-process': () => {
    const view = fanOutView();
    return sidebar(view, surface(view, { kind: 'select', runId: PROCESS }));
  },
};
