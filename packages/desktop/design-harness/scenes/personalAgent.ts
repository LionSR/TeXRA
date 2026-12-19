// Personal-agent proposal scenes: the real rail, conversation, settings view
// and review pane over fixture sessions, with the proposed elements (the
// "Needs you" list, pending wakes, the memory rows, working files) drawn in
// the app's own tokens. Everything under a `pa-` class is proposed, not built.
import { html, nothing, render, type TemplateResult } from 'lit';
import { Schema } from 'effect';

import { createReviewPane } from '@desktop/renderer/reviewPane.js';
import {
  MESSAGE_TYPES,
  RunIdSchema,
  type PendingRequest,
  type RunId,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import {
  BOARD_NOW,
  Log,
  local,
  subscribe,
  tail,
  viewOf,
} from '@test/shared/session/fanOutScenario';
import { waIcon } from '@ui/wa/webAwesomeIcons';

import {
  conversationPane,
  desktopFrame,
  display,
  project,
  rail,
  shellOf,
  transcriptBody,
} from './desktop';
import { settingsAt } from './settings';

// ── fixtures ────────────────────────────────────────────────────────────────

const runId = Schema.decodeUnknownSync(RunIdSchema);
const min = (n: number): number => n * 60_000;

type Row =
  | { readonly user: string }
  | { readonly reply: string }
  | {
      readonly tool: string;
      readonly input: Record<string, string>;
      readonly output: string;
    };

interface Chat {
  readonly id: RunId;
  readonly label: string;
  readonly startedAgo: number;
  readonly rows: readonly Row[];
  readonly done?: boolean;
}

/** A project's session: each chat is one top-level run with its transcript. */
function sessionOf(
  chats: readonly Chat[],
  requests: readonly PendingRequest[] = [],
): SessionView {
  const log = new Log();
  for (const chat of chats) {
    const start = BOARD_NOW - chat.startedAgo;
    log.emit(chat.id, start, {
      type: 'run.start',
      maxCostUsd: null,
      identity: { kind: 'agent', agent: 'assistant' },
      parent: null,
      provenance: null,
      takesFollowUps: true,
      grants: { own: {}, goal: [] },
    });
    log.emit(chat.id, start, {
      type: 'run.config',
      config: {
        label: chat.label,
        model: 'claude-sonnet-5-5',
        assignment: chat.label,
        program: null,
        inputFiles: [],
      },
    });
    log.emit(chat.id, start, {
      type: 'run.description',
      description: chat.label,
      by: 'user',
    });
    log.emit(chat.id, start, { type: 'run.activate' });
    log.emit(chat.id, start + 1, {
      type: 'run.position',
      payload: { at: 'turn.begin', turn: 1 },
    });
    for (const [index, row] of chat.rows.entries()) {
      const at = start + 1000 * (index + 1);
      if ('user' in row) {
        log.emit(chat.id, at, {
          type: 'log',
          level: 'info',
          messageType: MESSAGE_TYPES.USER_MESSAGE,
          message: row.user,
        });
      } else if ('reply' in row) {
        log.emit(chat.id, at, {
          type: 'log',
          level: 'info',
          messageType: MESSAGE_TYPES.MODEL_RESPONSE,
          message: row.reply,
        });
      } else {
        const logId = `${chat.id}-${index}`;
        log.emit(chat.id, at, {
          type: 'tool.start',
          logId,
          toolName: row.tool,
          input: row.input,
        });
        log.emit(chat.id, at + 1, {
          type: 'tool.end',
          logId,
          status: 'completed',
          result: { status: 'executed', output: row.output },
        });
      }
    }
    if (chat.done)
      log.emit(chat.id, start + min(2), {
        type: 'run.end',
        outcome: 'completed',
      });
  }
  const ids = chats.map((chat) => chat.id);
  return viewOf([
    subscribe(...ids),
    ...log.events.map(tail),
    log.drained(),
    local(ids, requests),
  ]);
}

const REFEREE = runId('a1a1a1a1a1a1');
const LEMMA3 = runId('a2a2a2a2a2a2');
const PORT = runId('b1b1b1b1b1b1');
const BUILD = runId('b2b2b2b2b2b2');
const SLIDES = runId('c1c1c1c1c1c1');
const CHECKIN = runId('d1d1d1d1d1d1');

const channelsPaper = (): SessionView =>
  sessionOf(
    [
      {
        id: REFEREE,
        label: 'Reply to referee 2',
        startedAgo: min(26),
        done: true,
        rows: [
          {
            user:
              'Draft the reply to referee 2. Their main point is the ' +
              'mostly-plus signature in Sec. 3. One paragraph per point, and ' +
              'write "we", not "the authors".',
          },
          {
            tool: 'bash',
            input: { command: 'cat reviews/referee2.txt' },
            output: 'Report of Referee 2\n...',
          },
          {
            tool: 'glob',
            input: { pattern: 'sections/*.tex' },
            output: 'Found 7 files for "sections/*.tex" in .',
          },
          {
            reply:
              'Drafted `reply/referee2.tex`: four points, one paragraph each.\n\n' +
              'Point 2 needs your decision. The referee asks for mostly-minus ' +
              'throughout, which would touch 31 equations. I kept mostly-plus ' +
              'and wrote the argument for it; tell me if you would rather switch.\n\n' +
              'The arXiv listing for v2 appears Monday morning. I will check it ' +
              'then and put the new identifier in the cover letter.',
          },
        ],
      },
      {
        id: LEMMA3,
        label: 'Fix Lemma 3 statement',
        startedAgo: min(9),
        rows: [{ user: 'Lemma 3 should assume the channel is unital.' }],
      },
    ],
    [
      {
        runId: LEMMA3,
        requestId: 'req-latexmk',
        payload: { kind: 'bash', data: { command: 'latexmk -pdf main.tex' } },
        answeredBy: 'bash',
      },
    ],
  );

const leanBlueprint = (): SessionView =>
  sessionOf(
    [
      {
        id: PORT,
        label: 'Port Lemma 4.2',
        startedAgo: min(64),
        rows: [{ user: 'Port Lemma 4.2 from the blueprint.' }],
      },
      {
        id: BUILD,
        label: 'Bump mathlib',
        startedAgo: min(180),
        done: true,
        rows: [{ user: 'Bump mathlib and fix what breaks.' }],
      },
    ],
    [
      {
        runId: PORT,
        requestId: 'req-statement',
        payload: {
          kind: 'userQuestion',
          data: {
            questions: [
              {
                question: 'Which statement of Lemma 4.2 should I formalize?',
                options: [
                  { label: 'As in the blueprint' },
                  { label: 'The stronger form from the appendix' },
                ],
                multiSelect: false,
                allowFreeText: true,
              },
            ],
          },
        },
        answeredBy: 'person',
      },
    ],
  );

const talkMarch = (): SessionView =>
  sessionOf([
    {
      id: SLIDES,
      label: 'Draft slides',
      startedAgo: min(200),
      done: true,
      rows: [{ user: 'Draft slides from the paper, 15 minutes.' }],
    },
  ]);

const coordinatorSession = (): SessionView =>
  sessionOf([
    {
      id: CHECKIN,
      label: 'Monday check-in',
      startedAgo: min(3),
      done: true,
      rows: [
        {
          reply:
            '**While you were away** (Fri 18:10 to Mon 08:50)\n\n' +
            '- **channels-paper**: the reply to referee 2 is drafted in ' +
            '`reply/referee2.tex`. One command is waiting for your approval.\n' +
            '- **lean-blueprint**: mathlib is bumped and `lake build` passes. ' +
            'Lemma 4.2 stopped on a question: two possible statements.\n' +
            '- **talk-march**: the slides draft is finished, 14 slides.\n\n' +
            '**What I did myself**\n\n' +
            '- Tidied your notes: merged 2 duplicates and archived 1 that the ' +
            'paper now contradicts. Nothing was deleted.\n' +
            '- Kept one follow-up: channels-paper checks the arXiv listing at 09:00.\n\n' +
            '**Suggested next**: answer the Lemma 4.2 question first. Two more ' +
            'lemmas depend on it.',
        },
      ],
    },
  ]);

const CP = display('CP', 'channels-paper');
const LB = display('LB', 'lean-blueprint');
const TM = display('TM', 'talk-march');
const CO = { ...display('CO', 'Coordinator'), coordinator: true as const };

// ── proposed elements ───────────────────────────────────────────────────────

/** Styles for the proposed elements, in the app's own tokens. Injected into
 *  the light DOM and into each shadow root that takes a proposed row. */
const PA_CSS = `
  .shell-sidebar-section[aria-label='Open projects'] .shell-waiting { display: none; }
  .pa-section { padding-bottom: var(--wa-space-xs); }
  .pa-row {
    display: grid;
    grid-template-columns: var(--height-control-compact, 22px) minmax(0, 1fr) auto;
    gap: var(--wa-space-2xs);
    align-items: center;
    min-height: 44px;
    padding-inline: var(--wa-space-2xs) var(--wa-space-xs);
    border-radius: var(--row-radius);
  }
  .pa-row.is-current { background: var(--surface-hover); }
  .pa-icon { display: grid; place-items: center; font-size: 13px; color: var(--color-text-secondary); }
  .pa-icon.warn { color: var(--color-warning); }
  .pa-icon.ok { color: var(--color-success); }
  .pa-text { min-width: 0; display: grid; line-height: 1.3; }
  .pa-title {
    font-size: var(--font-size-sm);
    color: var(--wa-color-text-normal);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .pa-sub, .pa-when {
    font-size: var(--font-size-xs);
    color: var(--color-text-secondary);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .pa-note {
    display: flex; align-items: center; gap: var(--wa-space-xs);
    margin: var(--wa-space-s) 0 0; padding: 0 var(--wa-space-m);
    font-size: var(--font-size-sm); color: var(--color-text-secondary);
  }
  .pa-note b { font-weight: var(--font-weight-semibold, 600); color: var(--wa-color-text-normal); }
  .pa-note .pa-grow { flex: 1 1 auto; min-width: 0; }
  .pa-link {
    border: 0; background: none; padding: 2px 6px; border-radius: var(--row-radius);
    font: inherit; color: var(--wa-color-brand-on-quiet, var(--color-text-secondary)); cursor: pointer;
  }
  .pa-woke {
    display: flex; align-items: center; gap: var(--wa-space-xs);
    padding: var(--wa-space-xs) var(--wa-space-m) var(--wa-space-s);
    font-size: var(--font-size-xs); color: var(--color-text-secondary);
  }
  .pa-wake {
    display: flex; align-items: center; gap: var(--wa-space-xs);
    padding: var(--wa-space-xs) var(--wa-space-s);
    border: var(--border-thin, 1px) solid var(--wa-color-surface-border);
    border-radius: var(--border-radius-medium, 8px);
    background: var(--wa-color-surface-default);
    font-size: var(--font-size-sm); color: var(--color-text-secondary);
  }
  .pa-wake b { font-weight: var(--font-weight-semibold, 600); color: var(--wa-color-text-normal); }
  .pa-wake .pa-grow { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

const paStyle = html`<style>
  ${PA_CSS}
</style>`;

/** Run `then` once `find` returns an element: the components render after
 *  the scene's template does. */
function whenReady<T extends Element>(
  find: () => T | null | undefined,
  then: (found: T) => void,
): void {
  const tick = (): void => {
    const found = find();
    if (found) then(found);
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** The first match of `selector` under `root`, shadow roots included. */
function deep(root: ParentNode, selector: string): Element | null {
  const direct = root.querySelector(selector);
  if (direct) return direct;
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) {
      const inner = deep(el.shadowRoot, selector);
      if (inner) return inner;
    }
  }
  return null;
}

/** Render `template` into a new block placed at the start or end of `host`. */
function place(
  host: Element | ShadowRoot,
  template: TemplateResult,
  where: 'start' | 'end',
): void {
  const block = document.createElement('div');
  render(
    html`<style>
        ${PA_CSS}
      </style>
      ${template}`,
    block,
  );
  if (where === 'start') host.prepend(block);
  else host.append(block);
}

const row = (
  icon: Parameters<typeof waIcon>[0],
  tone: 'warn' | 'ok' | '',
  title: string,
  sub: string,
  when: string,
  current = false,
) =>
  html`<div class="pa-row ${current ? 'is-current' : ''}">
    <span class="pa-icon ${tone}">${waIcon(icon)}</span>
    <span class="pa-text">
      <span class="pa-title">${title}</span>
      <span class="pa-sub">${sub}</span>
    </span>
    <span class="pa-when">${when}</span>
  </div>`;

/** The two proposed rail sections: what waits on the person across every
 *  project, and what the agents will come back to on their own. */
const attentionSections = (times: readonly string[]) => html`
  <section class="shell-sidebar-section pa-section" aria-label="Needs you">
    <div class="shell-sidebar-section-heading">
      <span class="overline">Needs you</span>
      <span class="shell-waiting" style="display:inline">3</span>
      <span></span>
    </div>
    ${row(
      'triangle-exclamation',
      'warn',
      'Approve latexmk -pdf main.tex',
      'channels-paper · Fix Lemma 3 statement',
      times[0] ?? '',
    )}
    ${row(
      'comment',
      'warn',
      'Which statement of Lemma 4.2?',
      'lean-blueprint · Port Lemma 4.2',
      times[1] ?? '',
    )}
    ${row(
      'circle-check',
      'ok',
      'Slides draft is ready',
      'talk-march · Draft slides',
      times[2] ?? '',
    )}
  </section>
  <section class="shell-sidebar-section pa-section" aria-label="Coming back">
    <div class="shell-sidebar-section-heading">
      <span class="overline">Coming back</span>
    </div>
    ${row(
      'clock',
      '',
      'Check the arXiv listing',
      'channels-paper · Reply to referee 2',
      times[3] ?? '',
    )}
    ${row(
      'clock',
      '',
      'Re-run lake build',
      'lean-blueprint · Bump mathlib',
      times[4] ?? '',
    )}
  </section>
`;

const withAttention = (times: readonly string[]): void =>
  whenReady(
    () => document.querySelector('#frame .shell-sidebar-scroll'),
    (scroll) => place(scroll, attentionSections(times), 'start'),
  );

const noteButton = (text: string) =>
  html`<button class="pa-link" type="button">${text}</button>`;

// ── scenes ──────────────────────────────────────────────────────────────────

const allProjects = (active: 'CP' | 'CO') => {
  const cp = project(CP, channelsPaper(), active === 'CP' ? REFEREE : null);
  const lb = project(LB, leanBlueprint());
  const tm = project(TM, talkMarch());
  return { cp, lb, tm };
};

/** The window on a Monday morning: what needs the person, what is coming
 *  back, a note the agent just kept, and the wake it set for itself. */
function sceneHome(): TemplateResult {
  const { cp, lb, tm } = allProjects('CP');
  const { run } = cp;
  withAttention(['4m', '1h', '3h', 'Mon 09:00', 'in 40m']);
  whenReady(
    () => deep(document, 'stage-list')?.shadowRoot?.querySelector('.log-rows'),
    (rows) =>
      place(
        rows,
        html`<div class="pa-note">
          ${waIcon('thumbtack')}
          <span class="pa-grow"
            >Remembered for every project:
            <b>replies to referees say "we", one paragraph per point</b></span
          >
          ${noteButton('Edit')} ${noteButton('Undo')}
        </div>`,
        'end',
      ),
  );
  return html`${paStyle}${desktopFrame(
    '288px minmax(0,1fr)',
    rail([cp, lb, tm], shellOf('CP', ['CP', 'LB', 'TM'])),
    conversationPane(
      cp,
      run ? transcriptBody(cp, run) : nothing,
      html`<div class="pa-wake">
        ${waIcon('clock')}
        <span class="pa-grow"
          ><b>Back Mon 09:00</b> · check the arXiv listing and update the cover
          letter</span
        >
        ${noteButton('Run now')} ${noteButton('Cancel')}
      </div>`,
    ),
  )}`;
}

/** The Coordinator after it woke itself: the recap is an ordinary message. */
function sceneCoordinator(): TemplateResult {
  const { cp, lb, tm } = allProjects('CO');
  const co = project(CO, coordinatorSession(), CHECKIN);
  const { run } = co;
  withAttention(['Sat', 'Sun', 'Sat', 'in 10m', 'in 40m']);
  whenReady(
    () => deep(document, 'stage-list')?.shadowRoot?.querySelector('.log-rows'),
    (rows) =>
      place(
        rows,
        html`<div class="pa-woke">
          ${waIcon('clock')}
          <span
            >Woke itself Mon 08:50. Set on Friday: "see what finished over the
            weekend".</span
          >
        </div>`,
        'start',
      ),
  );
  return html`${paStyle}${desktopFrame(
    '288px minmax(0,1fr)',
    rail([co, cp, lb, tm], shellOf('CO', ['CO', 'CP', 'LB', 'TM'])),
    conversationPane(co, run ? transcriptBody(co, run) : nothing),
  )}`;
}

interface Note {
  readonly text: string;
  readonly from: string;
}

const YOUR_NOTES: readonly Note[] = [
  {
    text: 'Replies to referees say "we", one paragraph per point.',
    from: 'channels-paper · Reply to referee 2 · today',
  },
  {
    text: 'Metric signature is mostly-plus in every paper.',
    from: 'channels-paper · Nov 28',
  },
  {
    text: 'Prefers British spelling; journal style overrides it.',
    from: 'talk-march · Nov 12',
  },
];

const PROJECT_NOTES: readonly Note[] = [
  {
    text: 'Build with latexmk -pdf main.tex; the appendix compiles separately.',
    from: 'Fix Lemma 3 statement · Dec 14',
  },
  {
    text: 'Referee 2 asked for mostly-minus; we kept mostly-plus and argued for it.',
    from: 'Reply to referee 2 · today',
  },
];

const MEMORY_CSS = `
  .pa-mem { display: grid; gap: var(--wa-space-m); margin-top: var(--wa-space-m); }
  .pa-mem-head { display: flex; align-items: baseline; gap: var(--wa-space-s); }
  .pa-mem-head strong { font-size: var(--font-size); }
  .pa-mem-head span { font-size: var(--font-size-sm); color: var(--color-text-secondary); }
  .pa-mem-head .pa-grow { flex: 1 1 auto; }
  .pa-mem-list {
    border: var(--border-thin, 1px) solid var(--wa-color-surface-border);
    border-radius: var(--border-radius-medium, 8px);
  }
  .pa-mem-item {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--wa-space-s);
    align-items: center; padding: var(--wa-space-s) var(--wa-space-m);
  }
  .pa-mem-item + .pa-mem-item { border-top: var(--border-thin, 1px) solid var(--wa-color-surface-border); }
  .pa-mem-text { font-size: var(--font-size-sm); color: var(--wa-color-text-normal); }
  .pa-mem-from { font-size: var(--font-size-xs); color: var(--color-text-secondary); margin-top: 2px; }
  .pa-mem-actions { display: flex; gap: var(--wa-space-2xs); color: var(--color-text-secondary); font-size: 13px; }
  .pa-mem-actions span { display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--row-radius); }
  .pa-tidy {
    display: flex; align-items: center; gap: var(--wa-space-s);
    padding: var(--wa-space-s) var(--wa-space-m);
    border-radius: var(--border-radius-medium, 8px);
    background: var(--wa-color-surface-lowered);
    font-size: var(--font-size-sm); color: var(--color-text-secondary);
  }
  .pa-tidy .pa-grow { flex: 1 1 auto; }
`;

const noteList = (title: string, size: string, notes: readonly Note[]) =>
  html`<div>
    <div class="pa-mem-head">
      <strong>${title}</strong>
      <span class="pa-grow">${size}</span>
      ${noteButton('Open folder')}
    </div>
    <div class="pa-mem-list" style="margin-top: var(--wa-space-xs)">
      ${notes.map(
        (note) =>
          html`<div class="pa-mem-item">
            <div>
              <div class="pa-mem-text">${note.text}</div>
              <div class="pa-mem-from">From ${note.from}</div>
            </div>
            <div class="pa-mem-actions">
              <span>${waIcon('pencil')}</span><span>${waIcon('trash')}</span>
            </div>
          </div>`,
      )}
    </div>
  </div>`;

/** Settings › Memory with the notes listed where the two folder buttons are
 *  today: what each note says, which conversation it came from, edit, delete,
 *  and the last tidy-up with its undo. */
function sceneMemory(): TemplateResult {
  whenReady(
    () =>
      deep(document, 'memory-tab')?.shadowRoot?.querySelector(
        '.memory-view-container',
      ),
    (container) => {
      container
        .querySelector<HTMLElement>('.memory-actions')
        ?.style.setProperty('display', 'none');
      const note = container.querySelector('.memory-note');
      if (note)
        note.textContent =
          'Agents keep short notes: some about you, used in every project, ' +
          'and some about this project. Each note says which conversation ' +
          'it came from. Edit or delete any of them here.';
      document.getElementById('frame')?.style.setProperty('height', '740px');
      place(
        container,
        html`<style>
            ${MEMORY_CSS}
          </style>
          <div class="pa-mem">
            <div class="pa-tidy">
              ${waIcon('clock-rotate-left')}
              <span class="pa-grow"
                >Tidied Sunday 03:10 while idle: merged 2 duplicates, archived 1
                note the paper contradicts. Nothing deleted.</span
              >
              ${noteButton('Review')} ${noteButton('Undo')}
            </div>
            ${noteList(
              'About you, in every project',
              '3 notes · 0.4k of 16k characters read at each request',
              YOUR_NOTES,
            )}
            ${noteList(
              'This project: channels-paper',
              '2 notes · 0.3k of 16k',
              PROJECT_NOTES,
            )}
          </div>`,
        'end',
      );
    },
  );
  return settingsAt('memory');
}

const REVIEW_CSS = `
  .pa-files-head {
    display: flex; align-items: baseline; gap: var(--wa-space-xs);
    padding: var(--wa-space-s) var(--wa-space-xs) var(--wa-space-2xs);
    font-size: var(--font-size-xs); color: var(--color-text-secondary);
  }
  .pa-files-head .overline { flex: 1 1 auto; }
  .pa-file {
    display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; align-items: center;
    gap: var(--wa-space-2xs); min-height: 28px; padding: 0 var(--wa-space-xs);
    font-size: var(--font-size-sm); color: var(--color-text-secondary);
  }
  .pa-file .pa-icon { font-size: 13px; }
  .pa-file-size { font-size: var(--font-size-xs); }
  .pa-files-foot {
    padding: var(--wa-space-xs); font-size: var(--font-size-xs);
    color: var(--color-text-secondary); line-height: 1.4;
  }
`;

const workingFile = (
  icon: Parameters<typeof waIcon>[0],
  name: string,
  size: string,
  save = false,
) =>
  html`<div class="pa-file">
    <span class="pa-icon">${waIcon(icon)}</span>
    <span class="truncate">${name}</span>
    ${save ? noteButton('Save to project') : html`<span class="pa-file-size">${size}</span>`}
  </div>`;

/** The Review pane with the conversation's working files under the changed
 *  files: scratch scripts and figures never show up as edits to the project,
 *  and one click moves a file into it. */
function sceneFiles(): TemplateResult {
  const frame = document.createElement('div');
  frame.id = 'frame';
  frame.style.cssText = 'width:900px;height:460px';
  const draw = (): void => {
    render(
      html`<section class="desktop-review-pane">
        ${pane.content(undefined)}
      </section>`,
      frame,
    );
  };
  const pane = createReviewPane(draw);
  pane.open({
    session: 'CP',
    command: 'desktop:showDiff',
    previewId: 'reply/referee2.tex',
    title: 'Compare referee2.tex',
    displayPath: 'reply/referee2.tex',
    originalText: '',
    proposedText:
      '\\section*{Reply to Referee 2}\n\n' +
      '\\paragraph{Point 1.} We thank the referee for the careful reading.\n' +
      '\\paragraph{Point 2.} We keep the mostly-plus signature because\n' +
      'Sec.~3 follows the conventions of the works it extends.\n',
    additions: 5,
    deletions: 0,
    language: 'latex',
  });
  pane.open({
    session: 'CP',
    command: 'desktop:showDiff',
    previewId: 'sections/setup.tex',
    title: 'Compare setup.tex',
    displayPath: 'sections/setup.tex',
    originalText: 'Let $\\Phi$ be a channel.\n',
    proposedText: 'Let $\\Phi$ be a unital channel.\n',
    additions: 1,
    deletions: 1,
    language: 'latex',
  });
  whenReady(
    () => frame.querySelector('.desktop-review-sidebar'),
    (sidebar) => {
      (sidebar as HTMLElement).style.gridTemplateRows = 'auto auto auto 1fr';
      const tree = sidebar.querySelector('wa-tree');
      const before = document.createElement('div');
      render(
        html`<style>
            ${PA_CSS} ${REVIEW_CSS}
          </style>
          <div class="pa-files-head">
            <span class="overline">In your project</span>
            <span>2 to review</span>
          </div>`,
        before,
      );
      tree?.before(before);
      place(
        sidebar,
        html`<div class="pa-files-head">
            <span class="overline">Working files</span>
            <span>no approval</span>
          </div>
          ${workingFile('file-code', 'count_signs.py', '1.2 kB')}
          ${workingFile('file-lines', 'touched.txt', '31 lines', true)}
          ${workingFile('file-lines', 'referee2-notes.md', '0.8 kB')}
          <div class="pa-files-foot">
            Kept with this conversation, outside the project folder. Deleted
            when the conversation is.
          </div>`,
        'end',
      );
    },
  );
  return html`${frame}`;
}

export const personalAgentScenes: Record<string, () => TemplateResult> = {
  'pa-home': sceneHome,
  'pa-coordinator': sceneCoordinator,
  'pa-memory': sceneMemory,
  'pa-files': sceneFiles,
};
