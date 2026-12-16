// Third-party imports
import { Effect } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import {
  CORE_DEPENDENCY_TOOLS,
  DEPENDENCY_USE,
  HEALTH_LATEX_TOOLS,
  IMAGE_LATEX_TOOLS,
  LATEX_TOOL_ENTRIES,
  missingLatexTools,
  SUPPORTED_LATEX_COMPILERS,
  type HealthLatexTool,
} from '@texra/shared/constants/latexToolchain';
import type { MissingTool } from '@texra/shared/session/hostSnapshot';
import { probeTool } from '@texra/utils/system/toolChecks';

/** One listed dependency as this machine has it. */
interface LatexToolHealth extends HealthLatexTool {
  readonly installed: boolean;
}

/** What {@link latexToolchainHealth} found. */
interface LatexToolchainHealth {
  /** A compiler `compileLatex2Pdf` can drive answers its probe: the
   *  settings view's TeX Distribution row reads the same set. */
  readonly compiler: boolean;
  /** Each dependency the report lists, in its row order. */
  readonly tools: readonly LatexToolHealth[];
}

/**
 * Whether this machine can build LaTeX: the compiler question and each
 * listed dependency, as data. A host words and paints it (`texra doctor`
 * prints a row per tool); a missing required tool is what fails the report.
 */
export const latexToolchainHealth = Effect.fn('latex.latexToolchainHealth')(
  function* (): Effect.fn.Return<
    LatexToolchainHealth,
    never,
    ChildProcessSpawner
  > {
    const names = new Set([
      ...SUPPORTED_LATEX_COMPILERS,
      ...HEALTH_LATEX_TOOLS.map((tool) => tool.name),
    ]);
    const tools = yield* Effect.forEach(names, probeTool, {
      concurrency: 'unbounded',
    });
    const installed = new Set(
      tools.filter((tool) => tool.installed).map((tool) => tool.name),
    );
    return {
      compiler: SUPPORTED_LATEX_COMPILERS.some((name) => installed.has(name)),
      tools: HEALTH_LATEX_TOOLS.map((tool) => ({
        ...tool,
        installed: installed.has(tool.name),
      })),
    };
  },
);

/**
 * The tools TeXRA's features need that this machine lacks (latexindent,
 * Perl, Ghostscript, GraphicsMagick or ImageMagick), as the dependency
 * banner lists them. Every probe answers `false` rather than failing, so
 * this has no failure of its own to mask; the banner is what tells the user.
 */
export const missingDependencyTools = Effect.fn('latex.missingDependencyTools')(
  function* (): Effect.fn.Return<MissingTool[], never, ChildProcessSpawner> {
    const tools = yield* Effect.forEach(
      [...CORE_DEPENDENCY_TOOLS, ...IMAGE_LATEX_TOOLS],
      probeTool,
      { concurrency: 'unbounded' },
    );
    // The tools of one requirement serve one use, so the first one's stands.
    return missingLatexTools(tools).map((names) => ({
      labels: names.map((name) => LATEX_TOOL_ENTRIES[name].label ?? name),
      usedFor: DEPENDENCY_USE[names[0]],
    }));
  },
);
