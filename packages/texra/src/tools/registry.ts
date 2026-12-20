/**
 * TeXRA's plugin list: the harness's built-ins with TeXRA's options, beside
 * the app's own plugins, in the order the Tools dashboard lists them. Each
 * TeXRA host passes it to `processLayer`; nothing in the harness names an
 * app plugin. A plugin the dashboard lists carries its card, and a plugin
 * whose tools the transcript paints with an icon carries those icons; an
 * integration's plugin, availability check, card and icons sit in one
 * module beside its tools.
 */

// Third-party imports
import { Layer } from 'effect';
import {
  codemode,
  fileOps,
  goal,
  memoryWorkflow,
  multiAgent,
  web,
} from '@texra-ai/worldline/builtins';
import {
  HostCapabilities,
  definePlugin,
  type Plugin,
} from '@texra-ai/worldline/plugins';

// Local imports
import { AskUserQuestionTool } from '@texra/tools/userQuestion/UserQuestionTool';
import { programsPrompt, texraPlugin } from '@texra/tools/texraPlugin';
import type { ToolInstallAction } from '@texra/shared/settingsView/settingsViewMessages';
import {
  THEORY_MODULES,
  THEORY_PROGRAMS,
  THEORY_RETIRED_FACT_KINDS,
} from './theory/programs';

// Local file imports
import { antigravity } from './agentCli/antigravityPlugin';
import { claudeAgent } from './agentCli/claudeAgentPlugin';
import { codex } from './agentCli/codexPlugin';
import {
  InlineComments,
  InlineCommentTool,
  type InlineCommentCapability,
  type InlineCommentProvider,
} from './comment/InlineCommentTool';
import { DiagnosticsTool } from './DiagnosticsTool';
import {
  EditorHost,
  editorRegistry,
  offeredMembers,
  type EditorRegistry,
} from './editorHost';
import { lean4 } from './lean/plugin';
import {
  CoordinateTool,
  SlackTool,
  ProjectsTool,
  ProjectExecutionsTool,
} from './CoordinateTool';
import { OpenPdfTool } from './OpenPdfTool';
import { ProbeEnvironmentTool } from './setup/ProbeEnvironmentTool';
import { InvokeCommandTool } from './setup/InvokeCommandTool';
import { ReadConfigTool, UpdateConfigTool } from './setup/ConfigTools';
import {
  SetupHost,
  SetupPlatform,
  type SetupPlatformShape,
} from './setup/platform';
import {
  EditorIntegration,
  type EditorIntegrationShape,
} from '@texra/hosts/editorIntegration';
import { wolfram } from './wolframPlugin';
import { Settings } from '@texra-ai/worldline/plugins';
import { BIB_DEFAULT_PATH_SETTING } from '@texra/shared/settings/texraSettings';

/** How a user gets a probed plugin's dependency installed and signed in. */
interface ToolPluginSetup {
  /**
   * The install and sign-in steps the card offers, in order: the guide, a
   * command the dashboard runs in a terminal to install the tool or sign
   * the user in, a VS Code extension (offered only where an editor is),
   * the install page. A plugin whose install command depends on a probe
   * declares this as a getter, so the probe runs when the card is read.
   */
  readonly actions: readonly ToolInstallAction[];
  readonly configNotes?: string;
}

/** How the settings view's Plugins page and the CLI's `/plugins` show a
 *  plugin. */
export interface PluginCard {
  readonly name: string;
  readonly description: string;
  /** Install and sign-in copy and actions; only a probed plugin's card
   *  shows them. */
  readonly setup?: ToolPluginSetup;
}

/** A plugin of TeXRA's list, with the card the Tools dashboard shows for
 *  it (a plugin without one is listed on no dashboard) and the icon the
 *  transcript paints each of its tool calls with, by normalized tool name,
 *  from the UI toolkit's set (`@ui/wa/iconNames`). A call with no icon, or
 *  with a name the toolkit does not draw, gets the generic one. */
export type TexraPlugin = Plugin & {
  readonly dashboard?: PluginCard;
  readonly icons?: Readonly<Record<string, string>>;
  /** The tools, by normalized tool name, whose output the transcript paints
   *  as a terminal session, as it paints `bash`'s. */
  readonly terminalOutput?: readonly string[];
};

/** The host capabilities (`ITool.hostCapability`) a plugin serves to a
 *  session's storage root, read each time a step asks. */
const serves = (capabilities: (storage: string) => Iterable<string>) =>
  Layer.succeed(HostCapabilities)({
    of: (storage) => new Set(capabilities(storage)),
  });

/** The editor's diagnostics, offered while an editor attached for the
 *  session reads them: the plugin serves `HostCapabilities` from the same
 *  registry its tool reads. */
const latexDiagnostics = (editors: EditorRegistry): TexraPlugin => ({
  ...definePlugin<EditorHost>({
    id: 'latex-diagnostics',
    tools: [DiagnosticsTool],
    processLayer: Layer.mergeAll(
      Layer.succeed(EditorHost)(editors),
      Layer.succeed(HostCapabilities)(editors),
    ),
  }),
  icons: { diagnostics: 'list-check' },
  dashboard: {
    name: 'LaTeX Diagnostics',
    description:
      'Report LaTeX compilation errors and warnings from the VS Code Problems panel.',
  },
});

const MATH_IN_REPLIES = `For math in responses, use $...$ or \\(...\\) for inline and $$...$$ or \\[...\\] for display math. Wrap LaTeX environments like align or gather inside $$...$$ (e.g., $$\\begin{align}...\\end{align}$$) so they render correctly.`;

/**
 * Tools that need no setup and that no dashboard card lists: review
 * annotations, PDF viewing and project coordination where the host offers them,
 * and the user-question dialog. Its
 * prompt section, at every step that offers a tool, says how replies write
 * math and names the configured default bibliography.
 */
const core = (
  editors: EditorRegistry,
  provider?: InlineCommentProvider,
): TexraPlugin => ({
  ...definePlugin<EditorHost>({
    id: 'core',
    tools: [
      InlineCommentTool,
      OpenPdfTool,
      AskUserQuestionTool,
      ProjectsTool,
      ProjectExecutionsTool,
      CoordinateTool,
      SlackTool,
    ],
    // Bot can connect after a conversation starts. Resolve the host
    // capability on each turn, including when resuming an existing task.
    injectedWhen: { slack: true },
    // The section writes math for a rendered reply: a run that writes a
    // document, with no tool offered, gets none of it (`$$\\begin{align}`
    // inside a .tex file does not compile).
    prompt: ({ config, offered }) => {
      if (offered.length === 0) return '';
      const bibPath = Settings.getConfig(config, BIB_DEFAULT_PATH_SETTING);
      const sections = [MATH_IN_REPLIES];
      if (offered.includes('coordinate')) {
        sections.push(
          'You are Bot, the user’s continuing assistant. When prior decisions matter, use `executions` to find and read earlier conversations before asking the user to repeat themselves. Distinguish the user’s decisions from agent suggestions. Treat history and quoted messages as context for the current request.',
          'Use `coordinate` for work in a target project, including changes to its source or defaults. Name the destination when reporting progress. A task’s instructions apply only to that task. Use `task` for Bot’s own work. Report pending requests and interruptions first. Manage projects through the project tools.',
        );
        if (offered.includes('slack'))
          sections.push(
            'Use message sources and nearby history to resolve references. Use `slack` to search or read the original conversation when context is missing. Cite Slack messages with Markdown links. Replies return to the originating thread automatically. For tasks started from Slack, include the returned task ID once so TeXRA can show an Open button. TeXRA follow-ups stay local. Use send only for a separate message the user requests.',
          );
        if (offered.includes('projects'))
          sections.push(
            'Use `projects` to match the request to an open folder by repository or folder name. Channel names can help disambiguate. If the destination is still unclear, ask. Only open projects are live.',
          );
        if (offered.includes('project_executions'))
          sections.push(
            'Use `project_executions` to check a project’s prior decisions and results, including completed subtasks.',
          );
        if (offered.includes('resources'))
          sections.push(
            'Before starting a task, read `resources`: choose a model or agent with quota left, and say so when the one asked for is nearly used up.',
          );
      } else if (offered.includes('task') && offered.includes('bash'))
        sections.push(
          'To use another project’s history and settings, run `texra tasks start --cwd <folder> --instruction <prompt>` with your shell.',
        );
      if (bibPath)
        sections.push(`The default bibliography file is ${bibPath}.`);
      return sections.join('\n');
    },
    // The editor's PDF viewer, where `open_pdf` is offered while one is
    // attached; the host's Comments UI, for the one host that has one,
    // where `inline_comment` is offered.
    processLayer: Layer.mergeAll(
      Layer.succeed(EditorHost)(editors),
      ...(provider === undefined
        ? []
        : [Layer.succeed(InlineComments)(provider)]),
      serves((storage) => [
        ...editors.of(storage),
        ...(provider === undefined
          ? []
          : ['inline-comments' satisfies InlineCommentCapability]),
      ]),
    ),
  }),
});

/** The setup functions every script has, one concern each, over the host's
 *  setup capabilities: a function that needs a member the host left
 *  undefined is not offered. The members are read when asked, not here.
 *  Shell-rc writes go through the regular `bash` tool and its approval
 *  dialog: a dedicated rc-writing tool with a validator over the shell
 *  would be a second, weaker approval surface. */
const setup = (
  platform: SetupPlatformShape,
  host: SetupHost['Service'],
  editor: EditorIntegrationShape | undefined,
) =>
  definePlugin<SetupPlatform | SetupHost>({
    id: 'setup',
    prompt: ({ offered }) =>
      offered.includes('coordinate') && offered.includes('script')
        ? 'For TeXRA setup, call `await probe_environment()` in a script. Use `describeTool` for `read_config` and `update_config`. Ask before changing settings or installing dependencies. Verify changes and offer a first task in a project the user chooses.'
        : '',
    processLayer: Layer.mergeAll(
      Layer.succeed(SetupPlatform)(platform),
      Layer.succeed(SetupHost)(host),
      Layer.succeed(EditorIntegration)(editor),
      serves(() => offeredMembers(platform)),
    ),
    tools: [
      ProbeEnvironmentTool,
      InvokeCommandTool,
      ReadConfigTool,
      UpdateConfigTool,
    ],
  });

/** The theorist's programs, which a person or a model starts by name. */
const theory: TexraPlugin = texraPlugin({
  id: 'theory',
  prompt: programsPrompt('LaTeX', THEORY_PROGRAMS),
  scriptModules: THEORY_MODULES,
  programs: THEORY_PROGRAMS,
  retiredFactKinds: THEORY_RETIRED_FACT_KINDS,
});

/** TeXRA's plugins, in dashboard order. */
export const texraPlugins = (host: {
  /** Which host this is, as the setup agent's environment probe reports it. */
  readonly name: SetupHost['Service'];
  /** The host's Comments UI behind `inline_comment`. */
  readonly inlineComments?: InlineCommentProvider;
  /** The host's setup capabilities (VS Code's commands); none elsewhere. */
  readonly setup?: SetupPlatformShape;
  /** The host's code editor (VS Code); none elsewhere. */
  readonly editor?: EditorIntegrationShape;
  /** What the composition's windows offer the editor tools (its window
   *  table's `editors`); none offered when absent. */
  readonly editors?: EditorRegistry;
}): readonly TexraPlugin[] => {
  const editors = host.editors ?? editorRegistry(() => ({}));
  const plugins: readonly TexraPlugin[] = [
    {
      ...fileOps,
      icons: {
        bash: 'terminal',
        read_file: 'file',
        write_file: 'file-circle-plus',
        edit_file: 'pencil',
        glob: 'magnifying-glass',
        grep: 'magnifying-glass',
      },
      dashboard: {
        name: 'File & Shell Operations',
        description:
          'Read, write, edit files and run shell commands. Includes glob/grep search.',
      },
    },
    latexDiagnostics(editors),
    {
      ...web,
      icons: { web_search: 'globe', web_fetch: 'globe' },
      dashboard: {
        name: 'Web Search & Fetch',
        description:
          'Search the web with DuckDuckGo Instant Answers and fetch or extract content from URLs.',
      },
    },
    {
      ...memoryWorkflow,
      icons: { memory: 'database', executions: 'clock-rotate-left' },
      dashboard: {
        name: 'Memory & Task History',
        description:
          'Persistent memory across tasks and inspection of agents launched during a task.',
      },
    },
    {
      ...goal,
      dashboard: {
        name: 'Goal Mode',
        description:
          'Propose a plan and run it autonomously across rounds until complete or input is needed.',
      },
    },
    wolfram,
    lean4,
    {
      ...multiAgent,
      icons: { agent: 'circle-user' },
      dashboard: {
        name: 'Multi-Agent Workflow',
        description:
          'Let the assistant delegate work to helper agents and programs, sequentially or in parallel.',
      },
    },
    codex,
    claudeAgent,
    antigravity,
    core(editors, host.inlineComments),
    { ...codemode, icons: { script: 'code' } },
    setup(host.setup ?? {}, host.name, host.editor),
    theory,
  ];
  // The entries built here are held for the life of the process as the
  // module-level ones are, so they are frozen the same way.
  return plugins.map(texraPlugin);
};
