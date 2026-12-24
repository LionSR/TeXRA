// Third-party imports
import { Effect } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import {
  HEALTH_LATEX_TOOLS,
  LATEX_DEPENDENCIES,
  LATEX_TOOL_ENTRIES,
  missingLatexTools,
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
   *  settings view's TeX distribution row reads the same set. */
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
    const tools = yield* Effect.forEach(
      HEALTH_LATEX_TOOLS,
      (tool) =>
        Effect.map(probeTool(tool.name), ({ installed }) => ({
          ...tool,
          installed,
        })),
      { concurrency: 'unbounded' },
    );
    return {
      compiler: tools.some(
        ({ name, installed }) =>
          installed && LATEX_TOOL_ENTRIES[name].drivesCompile === true,
      ),
      tools,
    };
  },
);

/**
 * The tools TeXRA's features need that this machine lacks (Ghostscript,
 * GraphicsMagick or ImageMagick), as the dependency
 * banner lists them. Every probe answers `false` rather than failing, so
 * this has no failure of its own to mask; the banner is what tells the user.
 */
export const missingDependencyTools = Effect.fn('latex.missingDependencyTools')(
  function* (): Effect.fn.Return<MissingTool[], never, ChildProcessSpawner> {
    const tools = yield* Effect.forEach(
      LATEX_DEPENDENCIES.image.needs.flat(),
      probeTool,
      { concurrency: 'unbounded' },
    );
    return missingLatexTools(tools).map((names) => ({
      labels: names.map((name) => LATEX_TOOL_ENTRIES[name].label ?? name),
    }));
  },
);
