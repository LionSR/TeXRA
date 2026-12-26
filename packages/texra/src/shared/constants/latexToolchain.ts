/**
 * LaTeX toolchain constants: the recommended LaTeX Workshop settings, the
 * dependency catalog with each tool's install record, the dependencies the
 * LaTeX tab reports, and the one renderer of install advice.
 */

import { LATEX_BUILD_DIRECTORY } from '@texra/common/files/fileHandlingRules';
import type { OsPlatform } from '@texra/shared/osPlatform';

/** Extension ID for the LaTeX Workshop VS Code extension. */
export const LATEX_WORKSHOP_EXT_ID = 'James-Yu.latex-workshop';

/** What LaTeX Workshop adds, where TeXRA recommends it or reports it. */
export const LATEX_WORKSHOP_FEATURES =
  'LaTeX compilation, PDF preview, and IntelliSense';

/**
 * A recommended VS Code setting: a scalar written as is, or an object merged
 * key-by-key into whatever the user already has set (rather than overwritten
 * wholesale).
 */
export type LatexRecommendedSetting = {
  readonly key: string;
  readonly name: string;
  readonly description: string;
} & (
  | { readonly kind: 'scalar'; readonly value: string }
  | {
      readonly kind: 'object';
      readonly value: Readonly<Record<string, boolean>>;
    }
);

/**
 * The VS Code settings the LaTeX page recommends, keyed as
 * `LatexSettingsStatus.editor.recommended` reports each one, in display
 * order. The extension's editor integration writes and inspects them; the
 * LaTeX tab renders them.
 */
export const LATEX_RECOMMENDED_SETTINGS = Object.freeze({
  outDir: Object.freeze({
    kind: 'scalar',
    key: 'latex-workshop.latex.outDir',
    value: `%DIR%/${LATEX_BUILD_DIRECTORY}/`,
    name: 'LaTeX output directory',
    description: 'Keeps compiled files out of the project root.',
  } as const),
  autoRevealExclude: Object.freeze({
    kind: 'object',
    key: 'explorer.autoRevealExclude',
    value: Object.freeze({ [`**/${LATEX_BUILD_DIRECTORY}/`]: true }),
    name: 'Explorer auto-reveal exclude',
    description: `Keeps the Explorer from opening ${LATEX_BUILD_DIRECTORY}/.`,
  } as const),
} as const satisfies Readonly<Record<string, LatexRecommendedSetting>>);

/** The key of one recommended setting. */
export type LatexRecommendedSettingField =
  keyof typeof LATEX_RECOMMENDED_SETTINGS;

// ============================================================
// Install records
// ============================================================

/**
 * How to install one tool, as data: its package for each package manager,
 * the other ways in, and notes. {@link installAdvice} renders it for one
 * platform, both as the guide a reader follows and as the command the LaTeX
 * tab copies or runs.
 */
interface InstallRecord {
  /** Homebrew formulae, on macOS. */
  readonly brew?: string;
  /** apt packages, on Linux. */
  readonly apt?: string;
  /** Scoop packages, on Windows. */
  readonly scoop?: string;
  /** The TeX package on Windows, through MiKTeX Console or `tlmgr`. */
  readonly tex?: string;
  /** A download page, per platform. */
  readonly url?: Partial<Record<OsPlatform, string>>;
  readonly notes?: Partial<Record<OsPlatform, string>>;
}

const TEX_DISTRIBUTION_INSTALL: InstallRecord = {
  brew: 'texlive',
  apt: 'texlive-full',
  scoop: 'miktex',
  url: {
    darwin: 'https://www.tug.org/mactex/mactex-download.html',
    win32: 'https://miktex.org/download',
  },
  notes: {
    darwin:
      'Alternatives:\n' +
      '  brew install --cask mactex-no-gui   (MacTeX without GUI apps)\n' +
      '  brew install --cask mactex          (full MacTeX, ~4 GB)',
    win32:
      'MiKTeX: choose "Install missing packages on the fly" when prompted.\n' +
      'Or TeX Live: https://tug.org/texlive/',
  },
};

const TEX_EXTRA = 'Part of most TeX Live distributions (texlive-extra-utils).';

const LATEXDIFF_INSTALL: InstallRecord = {
  brew: 'latexdiff',
  apt: 'latexdiff',
  tex: 'latexdiff',
  notes: {
    darwin: 'Also included with MacTeX (texlive-extra-utils).',
    linux: TEX_EXTRA,
    win32: TEX_EXTRA,
  },
};

// ============================================================
// Dependency catalog
// ============================================================

/**
 * What the toolchain health report (`latexToolchainHealth`, which
 * `texra doctor` prints) makes of one dependency. A missing `required` tool
 * fails the report, which is what sets the CLI's nonzero exit code; any other
 * missing one only warns. The report has no row for a tool without a role.
 *
 * Known residual, stated rather than hidden: `latexmk` is `required` even
 * though a pdflatex-only machine counts as having a compiler (the settings
 * view's TeX distribution row says the same) and `compileLatex2Pdf` falls
 * back to a single pdflatex pass on it (degraded: bibliography,
 * cross-references, and index may be incomplete). So such a machine passes
 * the compiler check and still fails on the latexmk row. Demoting latexmk to
 * a warning changes the doctor's exit code for a real machine configuration,
 * which is a product decision, not a consolidation.
 */
interface HealthRole {
  readonly required: boolean;
  /** What the tool does, which a row shows when it is installed. */
  readonly purpose: string;
}

/**
 * What the setup assistant (`probe_environment`) and the
 * settings view's LaTeX tab make of one dependency. A `required` tool is a
 * need of its own; the `image` tools are interchangeable, so they are one
 * need ({@link SETUP_NEEDS}). Neither surface probes a tool without a role.
 */
type ProbeRole = 'required' | 'image';

interface LatexToolEntry {
  /** The binary name, probed as `<name> --version` or on PATH. */
  readonly name: string;
  /** How to install it, rendered by {@link installAdvice}. */
  readonly install: InstallRecord;
  /** The version arguments, when not `--version` (GraphicsMagick has none). */
  readonly versionArgs?: readonly string[];
  /**
   * Other names the binary ships as, probed in turn when `name` does not
   * answer and searched for on Windows (`findCommand`): Ghostscript's
   * Windows builds are `gswin64c` and `gswin32c`.
   */
  readonly alternates?: readonly string[];
  /** Display name for missing-dependency lists; defaults to the name. */
  readonly label?: string;
  /**
   * A TeX Live Perl script, installed under `texmf-dist/scripts/<name>`: the
   * TeX database locates it (`kpsewhich`), and a copy without an extension
   * on Windows runs through `perl`.
   */
  readonly texLiveScript?: true;
  readonly health?: HealthRole;
  readonly probe?: ProbeRole;
  /**
   * True when `compileLatex2Pdf` can actually drive this compiler: it runs
   * `latexmk` and falls back to `pdflatex`, typed by {@link LatexCompiler}.
   * Nothing here can invoke `xelatex` or `lualatex` and no setting selects a
   * compiler, so they must not count as "a compiler is available".
   */
  readonly drivesCompile?: true;
}

/**
 * The one catalog of external LaTeX and image dependencies TeXRA runs, how
 * each is probed and installed, and what each one means to each consumer that
 * probes it. The runner and `probeTool` in `@texra/utils/system/toolChecks`
 * use this catalog for the health report, the setup assistant, the settings
 * view and the dependency banner.
 *
 * The order is the health report's row order, which `texra doctor` prints.
 *
 * Lives in `shared` rather than `tools` or `latex` because all three
 * subsystems consume it — and `tools` already depends on `latex`, so a
 * `latex`-side or `tools`-side home would create a cross-subsystem import
 * cycle (nothing checks that edge). `probe_environment`'s description lists
 * the probed entries from here.
 */
const LATEX_TOOLS = [
  {
    name: 'latexmk',
    install: {
      brew: 'latexmk',
      apt: 'latexmk',
      tex: 'latexmk',
      notes: { darwin: 'Also included with MacTeX.' },
    },
    health: { required: true, purpose: 'LaTeX build orchestration' },
    probe: 'required',
    drivesCompile: true,
    texLiveScript: true,
  },
  {
    name: 'pdflatex',
    install: TEX_DISTRIBUTION_INSTALL,
    health: { required: false, purpose: 'PDFLaTeX compiler' },
    probe: 'required',
    drivesCompile: true,
  },
  {
    name: 'xelatex',
    install: TEX_DISTRIBUTION_INSTALL,
    health: { required: false, purpose: 'XeLaTeX compiler' },
  },
  {
    name: 'lualatex',
    install: TEX_DISTRIBUTION_INSTALL,
    health: { required: false, purpose: 'LuaLaTeX compiler' },
  },
  {
    name: 'bibtex',
    install: TEX_DISTRIBUTION_INSTALL,
    health: { required: false, purpose: 'BibTeX bibliography processing' },
  },
  {
    name: 'biber',
    install: TEX_DISTRIBUTION_INSTALL,
    health: { required: false, purpose: 'Biber bibliography processing' },
  },
  {
    name: 'latexdiff',
    install: LATEXDIFF_INSTALL,
    health: { required: false, purpose: 'LaTeX diff generation' },
    probe: 'required',
    texLiveScript: true,
  },
  {
    name: 'perl',
    install: {
      apt: 'perl',
      url: { win32: 'https://strawberryperl.com/' },
      notes: {
        darwin:
          'Perl is pre-installed on macOS. If missing, reinstall via:\n  brew install perl',
      },
    },
    probe: 'required',
  },
  {
    name: 'gs',
    install: {
      brew: 'ghostscript',
      apt: 'ghostscript',
      scoop: 'ghostscript',
      url: {
        darwin: 'https://ghostscript.com/releases/gsdnld.html',
        win32: 'https://ghostscript.com/releases/gsdnld.html',
      },
    },
    alternates: ['gswin64c', 'gswin32c'],
    probe: 'required',
  },
  {
    // The Overleaf clone runs it; a missing git is reported there, not
    // probed.
    name: 'git',
    label: 'Git',
    install: {
      brew: 'git',
      apt: 'git',
      scoop: 'git',
      url: {
        darwin: 'https://git-scm.com/downloads',
        linux: 'https://git-scm.com/downloads',
        win32: 'https://git-scm.com/downloads',
      },
    },
  },
  {
    name: 'gm',
    label: 'GraphicsMagick',
    install: {
      brew: 'graphicsmagick',
      apt: 'graphicsmagick',
      scoop: 'graphicsmagick',
      url: {
        darwin: 'http://www.graphicsmagick.org/download.html',
        win32: 'http://www.graphicsmagick.org/download.html',
      },
      notes: {
        darwin: 'ImageMagick (brew install imagemagick) works in its place.',
        linux:
          'ImageMagick (sudo apt-get install -y imagemagick) works in its place.',
        win32: 'ImageMagick works in its place.',
      },
    },
    versionArgs: ['version'],
    probe: 'image',
  },
  {
    name: 'magick',
    label: 'ImageMagick',
    install: {
      brew: 'imagemagick',
      apt: 'imagemagick',
      url: {
        darwin: 'https://imagemagick.org/script/download.php',
        win32: 'https://imagemagick.org/script/download.php',
      },
    },
    probe: 'image',
  },
] as const satisfies readonly LatexToolEntry[];

type CatalogEntry = (typeof LATEX_TOOLS)[number];

/** A tool TeXRA runs or probes: one catalog name. */
export type LatexToolName = CatalogEntry['name'];

/** The tools that are TeX Live Perl scripts ({@link LatexToolEntry.texLiveScript}). */
export const TEX_LIVE_SCRIPTS: ReadonlySet<string> = new Set(
  LATEX_TOOLS.flatMap((tool: LatexToolEntry) =>
    tool.texLiveScript ? [tool.name] : [],
  ),
);

/** A catalog entry with its defaults filled in, as every reader takes it. */
type ResolvedLatexToolEntry = LatexToolEntry &
  Required<Pick<LatexToolEntry, 'label' | 'versionArgs' | 'alternates'>>;

/** Each catalog entry by its name: how the runner probes and installs it. */
// cast: the entries are keyed by every catalog name, one each.
export const LATEX_TOOL_ENTRIES = Object.freeze(
  Object.fromEntries(
    // Frozen through: the entries cross module boundaries, and an edited
    // install record would change what every later missing tool reports.
    // The records are frozen in place, so tools that share one still do.
    LATEX_TOOLS.map((tool: LatexToolEntry) => [
      tool.name,
      Object.freeze({
        ...tool,
        label: tool.label ?? tool.name,
        install: freezeInstall(tool.install),
        ...(tool.health && { health: Object.freeze({ ...tool.health }) }),
        versionArgs: Object.freeze([...(tool.versionArgs ?? ['--version'])]),
        alternates: Object.freeze([...(tool.alternates ?? [])]),
      }),
    ]),
  ),
) as Readonly<Record<LatexToolName, ResolvedLatexToolEntry>>;

function freezeInstall(record: InstallRecord): InstallRecord {
  if (record.url) Object.freeze(record.url);
  if (record.notes) Object.freeze(record.notes);
  return Object.freeze(record);
}

/** The names of the catalog tools `has` picks, in catalog order. */
const toolsThat = <Entry extends CatalogEntry>(
  has: (tool: CatalogEntry) => tool is Entry,
): readonly Entry['name'][] =>
  Object.freeze(LATEX_TOOLS.filter(has).map((tool) => tool.name));

/**
 * The dependency set the setup assistant and the settings view probe: the
 * LaTeX toolchain plus both image-tool candidates. Wider than the dependency
 * banner's (`missingDependencyTools`) on purpose: setup installs a whole
 * toolchain, while the banner names only what TeXRA's own features run.
 */
export const PROBED_LATEX_TOOLS = toolsThat((tool) => 'probe' in tool);

/** The image tools; either one alone satisfies the image capability. */
export const IMAGE_LATEX_TOOLS = toolsThat(
  (tool) => 'probe' in tool && tool.probe === 'image',
);

/**
 * How user-facing output names the image capability when neither candidate is
 * installed: one entry, not two, because either tool satisfies it.
 */
export const IMAGE_TOOL_LABEL = IMAGE_LATEX_TOOLS.join('/');

/**
 * What the setup assistant checks, each need met by any one of its tools:
 * every `required` tool alone, then the image tools together.
 */
export const SETUP_NEEDS: readonly (readonly (typeof PROBED_LATEX_TOOLS)[number][])[] =
  Object.freeze([
    ...toolsThat((tool) => 'probe' in tool && tool.probe === 'required').map(
      (name) => Object.freeze([name]),
    ),
    IMAGE_LATEX_TOOLS,
  ]);

/**
 * The needs among `needs` that no tool `probed` found installed meets, in
 * their order, each as the tools any one of which would meet it. Every
 * surface that says what is missing reads this rule: the settings view's
 * dependencies, the toolchain health report's compiler, the dependency
 * banner and the setup assistant's report.
 */
export function unmetNeeds<T extends string>(
  needs: readonly (readonly T[])[],
  probed: readonly { readonly name: string; readonly installed: boolean }[],
): (readonly T[])[] {
  const installed = new Set(
    probed.flatMap(({ name, installed }) => (installed ? [name] : [])),
  );
  return needs.filter((need) => !need.some((tool) => installed.has(tool)));
}

/** What one dependency means to the toolchain health report. */
export interface HealthLatexTool extends HealthRole {
  /** The binary name; `texra doctor`'s row id is `latex.<name>`. */
  readonly name: LatexToolName;
}

/** The dependencies the toolchain health report lists, in row order. */
export const HEALTH_LATEX_TOOLS: readonly HealthLatexTool[] = Object.freeze(
  LATEX_TOOLS.flatMap((tool) =>
    'health' in tool
      ? [Object.freeze({ name: tool.name, ...tool.health })]
      : [],
  ),
);

/**
 * The LaTeX-to-PDF compilers TeXRA can actually drive: the engines
 * `compileLatex2Pdf` runs, and the compiler need the health report and the
 * settings view's TeX-distribution row check ({@link LATEX_DEPENDENCIES}).
 */
export const SUPPORTED_LATEX_COMPILERS = toolsThat(
  (tool) => 'drivesCompile' in tool,
);

/** An engine `compileLatex2Pdf` runs. */
export type LatexCompiler = (typeof SUPPORTED_LATEX_COMPILERS)[number];

// ============================================================
// Install advice
// ============================================================

/** Official Homebrew one-liner install script. */
export const HOMEBREW_INSTALL_COMMAND =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';

/** Official Scoop install commands (PowerShell). */
export const SCOOP_INSTALL_COMMAND =
  'Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser; irm get.scoop.sh | iex';

/**
 * The dependencies the settings view's LaTeX tab reports, each one a field
 * of `LatexSettingsStatus.dependencies`. `needs` is what makes it installed:
 * every group, by any one tool of the group. `installs` is what its install
 * advice installs.
 */
export const LATEX_DEPENDENCIES = Object.freeze({
  compiler: Object.freeze({
    label: 'TeX distribution',
    needs: Object.freeze([SUPPORTED_LATEX_COMPILERS] as const),
    installs: Object.freeze(['pdflatex'] as const),
  } as const),
  latexdiff: Object.freeze({
    label: 'latexdiff',
    needs: Object.freeze([Object.freeze(['latexdiff'] as const)] as const),
    installs: Object.freeze(['latexdiff'] as const),
  } as const),
  image: Object.freeze({
    label: 'Image processing',
    needs: Object.freeze([
      Object.freeze(['gs'] as const),
      IMAGE_LATEX_TOOLS,
    ] as const),
    installs: Object.freeze(['gs', 'gm'] as const),
  } as const),
} as const satisfies Readonly<
  Record<
    string,
    {
      readonly label: string;
      readonly needs: readonly (readonly (typeof PROBED_LATEX_TOOLS)[number][])[];
      readonly installs: readonly LatexToolName[];
    }
  >
>);

/** A dependency the LaTeX tab reports. */
export type LatexDependency = keyof typeof LATEX_DEPENDENCIES;

/** Where `brew install` comes from, said once per guide. */
const HOMEBREW_NOTE = '"brew" requires Homebrew (https://brew.sh).';

/** The package manager each platform's commands use: the one the install
 *  advice names, the one detection looks for first, and the one the LaTeX
 *  tab asks for when it is missing. */
export const PLATFORM_PACKAGE_MANAGER = Object.freeze({
  darwin: 'brew',
  linux: 'apt',
  win32: 'scoop',
} as const satisfies Record<OsPlatform, string>);

/** A package manager TeXRA knows how to install dependencies with: one
 *  platform's. */
export type SystemPackageManager =
  (typeof PLATFORM_PACKAGE_MANAGER)[OsPlatform];

const MANAGER_INSTALL: Record<SystemPackageManager, string> = {
  brew: 'brew install',
  apt: 'sudo apt-get install -y',
  scoop: 'scoop install',
};

/** What {@link installAdvice} renders for one platform. */
export interface InstallAdvice {
  /** The steps to read, the text a missing tool reports. */
  readonly guide: string;
  /** One shell command over every package the platform's manager
   *  (`PLATFORM_PACKAGE_MANAGER`) has for them ("brew install ghostscript"),
   *  or null when it has none. A host offers it through
   *  {@link offeredInstallCommand}. */
  readonly command: string | null;
}

/**
 * How to install `tools` together on `platform`, titled `label`: one command
 * over their packages for the platform's package manager, then each tool's
 * other ways in and notes, then the command that checks each one. The check
 * names the tools asked about and a new terminal, which every host has: an
 * installer's PATH change does not reach a shell already open.
 */
export function installAdvice(
  label: string,
  tools: readonly LatexToolName[],
  platform: OsPlatform,
): InstallAdvice {
  const manager = PLATFORM_PACKAGE_MANAGER[platform];
  // Tools that share a record (the TeX distribution's) say it once.
  const records = [
    ...new Map(
      tools.map((tool) => {
        const entry = LATEX_TOOL_ENTRIES[tool];
        return [entry.install, entry.label] as const;
      }),
    ),
  ];
  const packages = [
    ...new Set(
      records.flatMap(([record]) => record[manager]?.split(' ') ?? []),
    ),
  ];
  const command =
    packages.length === 0
      ? null
      : `${MANAGER_INSTALL[manager]} ${packages.join(' ')}`;
  const sections = command ? [`Install ${label}:\n  ${command}`] : [];
  if (command && manager === 'brew') sections.push(HOMEBREW_NOTE);
  for (const [record, name] of records) {
    if (platform === 'win32' && record.tex) {
      sections.push(
        `${name} with MiKTeX: open MiKTeX Console → Packages → search "${record.tex}" → Install\n` +
          `With TeX Live: tlmgr install ${record.tex}`,
      );
    }
    const url = record.url?.[platform];
    if (url) sections.push(`Or download ${name}:\n  ${url}`);
    const notes = record.notes?.[platform];
    if (notes) sections.push(notes);
  }
  const checks = tools.map((tool) => {
    const { alternates, versionArgs } = LATEX_TOOL_ENTRIES[tool];
    // Ghostscript's Windows builds do not ship as `gs`.
    const binary = platform === 'win32' ? (alternates[0] ?? tool) : tool;
    return `  ${binary} ${versionArgs.join(' ')}`;
  });
  sections.push(
    `After installing, verify in a new terminal:\n${checks.join('\n')}`,
  );
  return Object.freeze({ guide: sections.join('\n\n'), command });
}

/**
 * The install command a host offers to copy or run: the advice's command,
 * once the package manager it is written for is installed (the host's
 * `platformManagerInstalled` answer).
 */
export function offeredInstallCommand(
  advice: InstallAdvice | null,
  managerInstalled: boolean,
): string | null {
  return managerInstalled ? (advice?.command ?? null) : null;
}
