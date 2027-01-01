// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  HEALTH_LATEX_TOOLS,
  LATEX_DEPENDENCIES,
  LATEX_TOOL_ENTRIES,
  unmetNeeds,
} from '@texra/shared/constants/latexToolchain';
import { probeTool } from '@texra/utils/system/toolChecks';

/** Whether this machine can build LaTeX: the compiler question and each
 *  listed dependency, in the report's row order. */
export const latexToolchainHealth = Effect.fn('latex.latexToolchainHealth')(
  function* () {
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
      // A compiler `compileLatex2Pdf` can drive answers its probe.
      compiler:
        unmetNeeds(LATEX_DEPENDENCIES.compiler.needs, tools).length === 0,
      tools,
    };
  },
);

/**
 * The tools TeXRA's features need that this machine lacks (Ghostscript,
 * GraphicsMagick or ImageMagick), as the dependency banner lists them.
 */
export const missingDependencyTools = Effect.fn('latex.missingDependencyTools')(
  function* () {
    const { needs } = LATEX_DEPENDENCIES.image;
    const tools = yield* Effect.forEach(needs.flat(), probeTool, {
      concurrency: 'unbounded',
    });
    return unmetNeeds(needs, tools).map((need) => ({
      labels: need.map((name) => LATEX_TOOL_ENTRIES[name].label),
    }));
  },
);
