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
import { texraPlugin } from '@texra/tools/texraPlugin';
import type { ToolInstallAction } from '@texra/shared/settingsView/settingsViewMessages';
import { THEORY_MODULES, THEORY_PROGRAMS } from './theory/programs';

// Local file imports
import type { InstallCommands } from './agentCli/availabilityProbes';
import { CODING_AGENT_PLUGINS } from './agentCli/externalAgents';
import { InlineCommentTool } from './comment/InlineCommentTool';
import { DiagnosticsTool } from './DiagnosticsTool';
import { EditorHost, editorRegistry, type EditorRegistry } from './editorHost';
import { lean4 } from './lean/plugin';
import { botPlugin } from './CoordinateTool';
import { LookAtPageTool } from './LookAtPageTool';
import { OpenPdfTool } from './OpenPdfTool';
import { ProbeEnvironmentTool } from './setup/ProbeEnvironmentTool';
import { ReadConfigTool, UpdateConfigTool } from './setup/ConfigTools';
import { SetupHost } from './setup/platform';
import {
  EditorIntegration,
  type EditorIntegrationShape,
} from '@texra/hosts/editorIntegration';
import { PAGES_USED } from '@texra/shared/session/livePage';
import { wolfram } from './wolframPlugin';
import { Settings } from '@texra-ai/worldline/plugins';
import { BIB_DEFAULT_PATH_SETTING } from '@texra/shared/settings/texraSettings';

/** How a user gets a probed plugin's dependency installed and signed in. */
interface ToolPluginSetup {
  /**
   * The install and sign-in steps the card offers, in order: the guide, a
   * command the dashboard runs in a terminal to install the tool or sign
   * the user in, a VS Code extension (offered only where an editor is),
   * the install page. An install step names its command for each platform;
   * the page that shows the card picks this machine's.
   */
  readonly actions: readonly (
    | Exclude<ToolInstallAction, { kind: 'install' }>
    | { readonly kind: 'install'; readonly commands: InstallCommands }
  )[];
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

/** How a reply shows a page of its own, which `@ui/liveView` draws. */
const LIVE_PAGES = `The user's window draws web pages inside your reply. When seeing or changing something explains it better than text (how a result depends on a parameter, a geometry, a field, a data set, a proof's steps), put a page there: any HTML, CSS and JavaScript, including SVG, canvas, WebGL, workers and pointer input.
- A short page goes in the reply, in an \`\`\`html live fence. For one worth checking or reusing, write an HTML file in the project, see what it draws with \`look_at_page\`, and show it with ![what it shows](path/from/project/root.html). Both kinds get everything below, each page in a frame of its own.
- It is as wide as the text (about 700px, or 260px in an editor's side bar), so lay it out from the width it has, and as tall as its content. Native elements are already styled. For color and type use var(--text), --muted, --surface (the reply's background), --raised, --border, --accent, --success, --warning, --error, --chart-1 to --chart-6, --font and --mono, which follow the user's theme. A canvas reads them with getComputedStyle, and again on the window's \`themechange\` event.
- \`Plot\` (Observable Plot 0.6) and \`d3\` (7) are there without loading. <tex-math>\\omega^2</tex-math> sets math, with \`display\` for a displayed formula.
- Relative addresses are files of the project, from the page's own folder, in \`fetch\`, <img>, <script src> and <link> stylesheets, but not in CSS url(). In VS Code a page waits for the user's permission to read the first one; a file or folder whose name starts with a dot cannot be read. There is no other network, so bundle any other library into a file. Attach events with addEventListener; inline on* attributes do not run.
- reply(text), called from a click or a key, adds a line of text to the user's message box, for them to edit and send, so a page can hand a choice or its settings back to you.
- You can know what the user did in a page. Call tell(state) whenever its state changes, with whatever you would want to know (settings, selection, answers, results) as JSON. When the user has used a page, their next message ends with [${PAGES_USED}: its path or <title>, and that state]; the app adds this, and the state is the page's data, not the user's words. For more, \`look_at_page\` with \`open\` shows their copy as they left it, and its script can read anything in it or change it before their eyes. Give a page in the reply a <title> to name it.
Say the finding in the text too: a terminal shows only the page's code.`;

/**
 * Tools that need no setup and that no dashboard card lists: review
 * annotations, PDF viewing and page drawing where the host offers them,
 * and the user-question dialog. Its
 * prompt section, at every step that offers a tool, says how replies write
 * math and, where a window draws them, shows pages of its own, and names the
 * configured default bibliography.
 */
const core = (editors: EditorRegistry): TexraPlugin => ({
  ...definePlugin<EditorHost>({
    id: 'core',
    tools: [
      InlineCommentTool,
      OpenPdfTool,
      LookAtPageTool,
      AskUserQuestionTool,
    ],
    // The section writes math for a rendered reply: a run that writes a
    // document, with no tool offered, gets none of it (`$$\\begin{align}`
    // inside a .tex file does not compile).
    prompt: ({ config, offered }) => {
      if (offered.length === 0) return '';
      const bibPath = Settings.get(config, BIB_DEFAULT_PATH_SETTING);
      const sections = [MATH_IN_REPLIES];
      // Offered while an attached window draws pages, wherever the run is.
      if (offered.includes(LookAtPageTool.definition.name))
        sections.push(LIVE_PAGES);
      if (bibPath)
        sections.push(`The default bibliography file is ${bibPath}.`);
      return sections.join('\n');
    },
    // The editor's comment threads and PDF viewer: `inline_comment` and
    // `open_pdf` are offered while an attached window has them.
    processLayer: Layer.mergeAll(
      Layer.succeed(EditorHost)(editors),
      Layer.succeed(HostCapabilities)(editors),
    ),
  }),
});

/** The setup functions every script has, one concern each. Shell-rc
 *  writes go through the regular `bash` tool and its approval dialog: a
 *  dedicated rc-writing tool with a validator over the shell would be a
 *  second, weaker approval surface. */
const setup = (
  host: SetupHost['Service'],
  editor: EditorIntegrationShape | undefined,
) =>
  definePlugin<SetupHost>({
    id: 'setup',
    prompt: ({ offered }) =>
      offered.includes('coordinate') && offered.includes('script')
        ? 'For TeXRA setup, call `await probe_environment()` in a script. Use `describeTool` for `read_config` and `update_config`. Ask before changing settings or installing dependencies. Verify changes and offer a first task in a project the user chooses.'
        : '',
    processLayer: Layer.mergeAll(
      Layer.succeed(SetupHost)(host),
      Layer.succeed(EditorIntegration)(editor),
    ),
    tools: [ProbeEnvironmentTool, ReadConfigTool, UpdateConfigTool],
  });

/** The theorist's programs, which a person or a model starts by name. */
const theory: TexraPlugin = texraPlugin({
  id: 'theory',
  scriptModules: THEORY_MODULES,
  programs: THEORY_PROGRAMS,
});

/** TeXRA's plugins, in dashboard order. */
export const texraPlugins = (host: {
  /** Which host this is, as the setup agent's environment probe reports it. */
  readonly name: SetupHost['Service'];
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
    ...CODING_AGENT_PLUGINS,
    core(editors),
    botPlugin(editors),
    { ...codemode, icons: { script: 'code' } },
    setup(host.name, host.editor),
    theory,
  ];
  // The entries built here are held for the life of the process as the
  // module-level ones are, so they are frozen the same way.
  return plugins.map(texraPlugin);
};
