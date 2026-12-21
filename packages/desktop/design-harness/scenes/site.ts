// The website's pictures (docs/public/app): the real rail and task view over
// folded session views, each stopped after a number of beats (`?step=`), so
// the site can play a task. The tasks are illustrations in plain words.
import { signal } from '@lit-labs/signals';
import { html, type TemplateResult } from 'lit';

import {
  shellSidebarTemplate,
  type RailProject,
} from '@desktop/renderer/desktopShell.js';
import {
  MESSAGE_TYPES,
  type PendingRequest,
  type RunId,
  RunIdSchema,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import {
  BOARD_NOW,
  emptyView,
  subscribe,
  local,
  Log,
  tail,
  viewOf,
} from '@test/shared/session/fanOutScenario';
import {
  emptyHostSnapshot,
  type HostSnapshot,
  type ProjectDisplay,
} from '@texra/shared/session/hostSnapshot';
import {
  applySurfaceAction,
  emptySurface,
  type Surface,
  type SurfaceAction,
} from '@texra/shared/session/surface';
import { Schema } from 'effect';

const NO_GRANTS = Object.freeze({
  own: Object.freeze({}),
  goal: Object.freeze([]),
});
const id = (n: number): RunId =>
  Schema.decodeUnknownSync(RunIdSchema)(n.toString(16).padStart(12, 'a'));
const step = Number(
  new URLSearchParams(location.search).get('step') ?? Infinity,
);

/** A task told in beats; those after `step` have not happened yet. */
class Story {
  private readonly log = new Log();
  private readonly here: RunId[] = [];
  private beat = 0;
  /** Minutes before the board's clock. */
  private at = 0;

  /** The next beat, `minutesAgo`. */
  next(minutesAgo: number): this {
    this.beat += 1;
    this.at = BOARD_NOW - minutesAgo * 60_000;
    return this;
  }
  private get told(): boolean {
    return this.beat <= step;
  }

  start(
    n: number,
    label: string,
    model: string,
    {
      parent,
      agent = 'assistant',
      kind = 'agent',
      task = label,
    }: {
      parent?: number;
      agent?: string;
      kind?: 'agent' | 'script';
      task?: string;
    } = {},
  ): this {
    if (!this.told) return this;
    const run = id(n);
    this.log.emit(run, this.at, {
      type: 'run.start',
      maxCostUsd: null,
      identity:
        kind === 'script'
          ? { kind, title: label }
          : agent === 'assistant'
            ? { kind, agent }
            : { kind, agent, tool: agent },
      parent: parent === undefined ? null : this.log.parent(id(parent)),
      provenance: null,
      takesFollowUps: parent === undefined,
      grants: NO_GRANTS,
    });
    this.log.emit(run, this.at, {
      type: 'run.config',
      config: {
        label,
        model,
        assignment: task,
        program: null,
        inputFiles: [],
      },
    });
    if (parent === undefined)
      this.log.emit(run, this.at, {
        type: 'run.description',
        by: 'user',
        description: label,
      });
    this.log.emit(run, this.at, { type: 'run.activate' });
    this.log.emit(run, this.at, {
      type: 'run.position',
      payload: { at: 'turn.begin', turn: 1 },
    });
    this.here.push(run);
    return this;
  }
  ask(n: number, message: string): this {
    return this.say(n, message, MESSAGE_TYPES.USER_MESSAGE);
  }
  say(
    n: number,
    message: string,
    messageType:
      | typeof MESSAGE_TYPES.USER_MESSAGE
      | typeof MESSAGE_TYPES.MODEL_RESPONSE = MESSAGE_TYPES.MODEL_RESPONSE,
  ): this {
    if (this.told)
      this.log.emit(id(n), this.at, {
        type: 'log',
        level: 'info',
        messageType,
        message,
      });
    return this;
  }
  tool(n: number, toolName: string, input: Schema.Json, output?: string): this {
    if (!this.told) return this;
    const logId = `call-${toolName}`;
    this.log.emit(id(n), this.at, {
      type: 'tool.start',
      logId,
      toolName,
      input,
    });
    if (output !== undefined)
      this.log.emit(id(n), this.at, {
        type: 'tool.end',
        logId,
        status: 'completed',
        result: { status: 'executed', output },
      });
    return this;
  }
  /** The answer of a call told in an earlier beat. */
  answer(n: number, toolName: string, output: string): this {
    if (this.told)
      this.log.emit(id(n), this.at, {
        type: 'tool.end',
        logId: `call-${toolName}`,
        status: 'completed',
        result: { status: 'executed', output },
      });
    return this;
  }
  end(...runs: number[]): this {
    if (this.told)
      for (const n of runs) {
        this.log.emit(id(n), this.at, {
          type: 'run.end',
          outcome: 'completed',
        });
        this.here.splice(this.here.indexOf(id(n)), 1);
      }
    return this;
  }
  private readonly requests: PendingRequest[] = [];
  /** A command that waits for an answer. */
  approve(n: number, command: string): this {
    if (this.told)
      this.requests.push({
        runId: id(n),
        requestId: `req-${n}`,
        payload: { kind: 'bash', data: { command } },
        answeredBy: 'bash',
      });
    return this;
  }
  view(): SessionView {
    return viewOf([
      subscribe(id(1)),
      ...this.log.events.map(tail),
      local([...this.here], this.requests),
    ]);
  }
}

const PROJECT: ProjectDisplay = { key: 'ym', name: 'yang-mills' };

function host(model: string, label: string): HostSnapshot {
  return {
    ...emptyHostSnapshot(PROJECT),
    tools: {
      icons: {
        bash: 'terminal',
        read_file: 'file',
        write_file: 'pencil',
        edit_file: 'pencil',
        script: 'code',
        subagent: 'robot',
      },
      terminalOutput: [],
    },
    modelOptions: [{ value: model, label, availability: 'provider-key' }],
  };
}

function appFrame(
  story: Story,
  shown: number,
  model: [string, string],
  size: {
    width: number;
    height: number;
    rail?: readonly RailProject[];
    activity?: boolean;
  },
): TemplateResult {
  const view = story.view();
  const surface: Surface = applySurfaceAction(emptySurface(PROJECT.key), {
    kind: 'select',
    runId: id(shown),
  });
  const noop = () => {};
  const mine: RailProject = {
    display: PROJECT,
    view: view.listing,
    surface,
  };
  const others = size.rail ?? [];
  return html`<div
    class="h-desktop"
    id="frame"
    style="width:${size.width}px;height:${size.height}px;border:0;grid-template-columns:${
      size.rail ? '232px ' : ''
    }minmax(0,1fr)"
  >
    ${
      size.rail
        ? shellSidebarTemplate(
            {
              projects: [mine, ...others],
              recent: [],
              shell: {
                active: PROJECT.key,
                open: [PROJECT.key, ...others.map((p) => p.display.key)],
                collapsed: others.map((p) => p.display.key),
              },
              commandsTitle: 'Commands',
            },
            {
              onNewTask: noop,
              onBot: noop,
              onBotHistory: noop,
              onNextRequest: noop,
              onOpenCommands: noop,
              onOpenFolder: noop,
              onOpenRecent: noop,
              onSelectProject: noop,
              onProjectAction: noop,
              onToggleProject: noop,
              onOpenSettings: noop,
            },
          )
        : ''
    }
    <progress-app
      style="min-width:0;min-height:0;height:100%"
      .view=${view}
      .snapshots=${signal(view)}
      .surface=${surface}
      .host=${host(...model)}
      .activityOpen=${size.activity ?? true}
      placement="embedded"
      @surface-action=${(event: CustomEvent<SurfaceAction>) => {
        const app = event.currentTarget as HTMLElement & { surface: Surface };
        app.surface = applySurfaceAction(app.surface, event.detail);
      }}
    ></progress-app>
  </div>`;
}

const GPT = 'openai/gpt-6.2-sol';
const OPUS = 'anthropic/claude-opus-5-6';
const GEMINI = 'google/gemini-4-carbon';
const DEEPSEEK = 'deepseek/deepseek-v4-pro';
const KIMI = 'moonshot/kimi-k3.1-pro';

function society(): TemplateResult {
  const story = new Story()
    .next(190)
    .start(1, 'Work on the mass gap', GPT)
    .ask(
      1,
      'Work on the Yang–Mills mass gap. Use as many agents as you need, and have some of them try to prove you wrong.',
    )
    .next(188)
    .say(
      1,
      'I split the work into groups. Each has a lead that starts its own agents, and what is established goes into `progress.tex`.',
    )
    .start(2, 'Read everything', DEEPSEEK, { parent: 1 })
    .start(3, 'Papers before 2000', DEEPSEEK, { parent: 2 })
    .start(4, 'Papers since 2000', KIMI, { parent: 2 })
    .start(5, 'Easy case', GPT, { parent: 1 })
    .start(6, 'First proof', GPT, { parent: 5 })
    .start(7, 'Second proof', GEMINI, { parent: 5 })
    .next(150)
    .start(8, 'Hard case', GPT, { parent: 1 })
    .start(9, 'Attempt 1', GPT, { parent: 8 })
    .start(10, 'Attempt 2', OPUS, { parent: 8 })
    .start(11, 'Attempt 3', GEMINI, { parent: 8 })
    .start(12, 'Prove us wrong', OPUS, { parent: 1 })
    .start(13, 'Look for counterexamples', OPUS, { parent: 12 })
    .start(14, 'Test small cases', KIMI, { parent: 12 })
    .end(3, 4, 2)
    .tool(
      1,
      'write_file',
      { path: 'progress.tex', content: '…' },
      'Wrote progress.tex',
    )
    .next(40)
    .end(6, 7, 5, 13)
    .say(
      1,
      '**Easy case:** proved twice, by two groups that did not see each other’s work.\n\n**Main argument:** wrong. It would also prove something known to be false, so I stopped it.\n\n**Hard case:** still open. Three attempts, and each stops at the same step.',
    )
    .end(9, 12)
    .next(1)
    .start(15, 'A new idea', GPT, { parent: 1 })
    .start(16, 'Work out the first step', GPT, { parent: 15 })
    .start(17, 'Try to break it', OPUS, { parent: 15 })
    .start(18, 'Check it on small cases', KIMI, { parent: 15 })
    .say(
      1,
      'That step looks out of reach head on, which suggests **coming at it from the other side**. I opened a new group on it.',
    );
  const other = (key: string, name: string): RailProject => {
    const view = emptyView();
    return {
      display: { key, name },
      view: view.listing,
      surface: emptySurface(key),
    };
  };
  return appFrame(story, 1, [GPT, 'GPT-6.2 Sol'], {
    width: 1240,
    height: 690,
    rail: [other('tn', 'tensor-notes'), other('sc', 'spin-chain')],
  });
}

const CARD = { width: 780, height: 500 };

function script(): TemplateResult {
  const story = new Story()
    .next(12)
    .start(1, 'Prove the easy case', GPT)
    .ask(1, 'Prove the easy case. Do not trust a single attempt.')
    .next(11)
    .say(
      1,
      'I’ll run three independent attempts, have another model compare them, and write up what survives.',
    )
    .tool(1, 'script', {
      title: 'Three proofs, one judge',
      code: [
        '// Attempts that cannot see each other.',
        "const ways = ['algebra', 'geometry', 'probability'];",
        'const proofs = await Promise.all(',
        '  ways.map((way) =>',
        '    self(`Prove it by ${way}.`, { fork: false })),',
        ');',
        '',
        '// Another model looks for gaps.',
        'const review = await self(',
        "  'Find every gap:\\n' +",
        "    proofs.map((p) => p.response).join('\\n'),",
        '  {',
        '    fork: false,',
        "    model: 'anthropic/claude-opus-5-6',",
        '  },',
        ');',
        'return review.response;',
      ].join('\n'),
    })
    .start(2, 'Three proofs, one judge', GPT, { parent: 1, kind: 'script' })
    .start(3, 'By algebra', GPT, { parent: 2 })
    .start(4, 'By geometry', GPT, { parent: 2 })
    .start(5, 'By probability', GPT, { parent: 2 })
    .next(4)
    .end(3, 4, 5)
    .start(6, 'Find the gaps', OPUS, { parent: 2 })
    .next(1)
    .answer(1, 'script', 'Algebra and geometry hold. Probability skips a case.')
    .end(6, 2)
    .say(
      1,
      'Two of the three proofs hold. The third skips a case. I wrote the shorter one into `easy-case.tex`.',
    )
    .end(1);
  return appFrame(story, 1, [GPT, 'GPT-6.2 Sol'], CARD);
}

function tidy(): TemplateResult {
  const story = new Story()
    .next(95)
    .start(1, 'Tidy up the paper', GPT)
    .ask(
      1,
      'The paper is getting long. Tidy it up: merge, shorten and delete. Every result must still hold.',
    )
    .next(94)
    .say(
      1,
      'One agent on each kind of clutter, and a last one to recheck it all.',
    )
    .start(2, 'Merge repeated lemmas', OPUS, { parent: 1 })
    .start(3, 'Find a shorter main proof', GPT, { parent: 1 })
    .start(4, 'One notation throughout', GEMINI, { parent: 1 })
    .start(5, 'Delete dead ends', DEEPSEEK, { parent: 1 })
    .start(6, 'Simplify the Lean code', GPT, { parent: 1 })
    .next(50)
    .end(4, 5)
    .next(20)
    .end(2, 3, 6)
    .start(7, 'Recheck every result', OPUS, { parent: 1 })
    .next(1)
    .end(7)
    .say(
      1,
      [
        'The paper is a third of its length, and it **proves more**: two lemmas merged into a stronger one.',
        '',
        '| | Before | After |',
        '| --- | --- | --- |',
        '| Pages | 61 | **23** |',
        '| Lemmas | 48 | **19** |',
        '| Main proof | 9 pages | **2 pages** |',
        '| Lines of Lean | 6,140 | **2,310** |',
        '',
        'Lean accepts all 19 lemmas and the main theorem.',
      ].join('\n'),
    )
    .end(1);
  return appFrame(story, 1, [GPT, 'GPT-6.2 Sol'], { ...CARD, activity: false });
}

/** A command waiting for an answer under the Ask policy. */
function approve(): TemplateResult {
  const story = new Story()
    .next(2)
    .start(1, 'Check Appendix B', OPUS)
    .ask(1, 'Check the signs in Appendix B, then compile.')
    .next(1)
    .say(
      1,
      'Equation (B.7) has the wrong sign: the boundary term changes sign when you integrate by parts. I corrected it and the two equations that use it. Next, I will compile the paper.',
    )
    .approve(1, 'latexmk -pdf main.tex');
  return appFrame(story, 1, [OPUS, 'Opus 5.6'], {
    ...CARD,
    height: 470,
    activity: false,
  });
}

/** The quick start's question. */
function first(): TemplateResult {
  const story = new Story()
    .next(4)
    .start(1, 'Always prime?', GPT)
    .ask(
      1,
      'Is n² + n + 41 prime for every whole number n? Use three agents that do not see each other’s work: one tries to prove it, one tries to refute it, and one computes. Then compare what they found.',
    )
    .next(3)
    .start(2, 'Prove it', GPT, { parent: 1 })
    .start(3, 'Refute it', GPT, { parent: 1 })
    .start(4, 'Compute it', GPT, { parent: 1 })
    .next(2)
    .end(3, 4)
    .next(1)
    .end(2)
    .say(
      1,
      [
        '**No.** It first fails at n = 40, where it is 1681 = 41 × 41.',
        '',
        '- **Prove it:** found no proof.',
        '- **Refute it:** n² + n + 41 = n(n + 1) + 41, so at n = 40 it is 40 × 41 + 41 = 41².',
        '- **Compute it:** prime for every n from 0 to 39, and not at 40.',
      ].join('\n'),
    )
    .end(1);
  return appFrame(story, 1, [GPT, 'GPT-6.2 Sol'], { ...CARD, height: 470 });
}

/** A proof that Lean accepts. */
function lean(): TemplateResult {
  const story = new Story()
    .next(6)
    .start(1, 'Prove oddSum_eq_sq', GPT)
    .ask(
      1,
      'Prove oddSum_eq_sq in Proofs/Basic.lean: the first n odd numbers add up to n².',
    )
    .next(2)
    .tool(
      1,
      'lean_diagnostics',
      { path: 'Proofs/Basic.lean' },
      'No errors or warnings.',
    )
    .next(1)
    .say(
      1,
      [
        'Proved, by induction on `n`. Lean accepts the file, with no `sorry`.',
        '',
        '```lean',
        'theorem oddSum_eq_sq (n : ℕ) :',
        '    ∑ i ∈ Finset.range n, (2 * i + 1) = n ^ 2 := by',
        '  induction n with',
        '  | zero => simp',
        '  | succ n ih => rw [Finset.sum_range_succ, ih]; ring',
        '```',
      ].join('\n'),
    )
    .end(1);
  return appFrame(story, 1, [GPT, 'GPT-6.2 Sol'], {
    ...CARD,
    height: 460,
    activity: false,
  });
}

/** The welcome page as models are connected and coding agents turned on. */
function agents(): TemplateResult {
  const view = emptyView();
  const model = (provider: string, label: string) => ({
    provider,
    label,
    availability: 'provider-key' as const,
  });
  const on = (n: number) => n < step;
  return html`<div
    class="h-desktop"
    id="frame"
    style="width:780px;height:600px;border:0;grid-template-columns:minmax(0,1fr)"
  >
    <progress-app
      style="min-width:0;min-height:0;height:100%"
      .view=${view}
      .snapshots=${signal(view)}
      .surface=${applySurfaceAction(emptySurface(PROJECT.key), { kind: 'selectNew' })}
      .host=${
        {
          ...emptyHostSnapshot(PROJECT),
          onboarding: 'setup',
          cliAgents: [
            {
              id: 'codex',
              name: 'OpenAI Codex CLI',
              detail: '',
              enabled: on(1),
            },
            {
              id: 'claude-code',
              name: 'Claude Code CLI',
              detail: '',
              enabled: on(2),
            },
            {
              id: 'antigravity',
              name: 'Google Antigravity CLI',
              detail: '',
              enabled: on(3),
            },
          ],
          setup: {
            ready: true,
            models: [
              {
                provider: 'openai',
                label: 'OpenAI',
                availability: 'subscription-access',
                usageRoute: 'chatgpt-subscription',
              },
              model('anthropic', 'Anthropic'),
              model('google', 'Google'),
              model('deepseek', 'DeepSeek'),
              model('moonshot', 'Moonshot'),
            ],
          },
        } satisfies HostSnapshot
      }
      placement="embedded"
    ></progress-app>
  </div>`;
}

export const siteScenes: Record<string, () => TemplateResult> = {
  'site-society': society,
  'site-script': script,
  'site-tidy': tidy,
  'site-agents': agents,
  'site-approve': approve,
  'site-lean': lean,
  'site-first': first,
};
