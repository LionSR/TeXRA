/**
 * The Lean tools' language services: the `lake env lean --server` pool in
 * `./direct/leanServerPool`, served as the Lean 4 plugin's process layer.
 */

import { Context, type Effect, type Scope } from 'effect';

import type { LeanServerInfo } from './leanServerInfo';
import type {
  LeanFailed,
  LeanInspection,
  LeanInspectionReply,
  LeanProjectCommand,
  FetchDiagnosticsResult,
} from './leanTypes';

/** A TeXRA project's storage root identifies the project across runs. */
export interface LeanRun {
  readonly project: string;
  readonly scope: Scope.Scope;
}

/**
 * The pool's operations, each run once by the native tool dispatcher. Each
 * fails with `LeanFailed`, whose message the tool reports as its failure.
 *
 * The run holds the Lake roots it uses until it ends. Project commands
 * can use roots held by other runs of the same TeXRA project.
 *
 * Every file parameter is an absolute path: the calling tool resolves the
 * model's input against the run's working directory (`resolveToolPath` in
 * `LspTools.ts`) before the call. The pool normalizes it once, when it finds
 * the file's Lake project, and hands its server that path.
 */
interface LeanLanguageServicesShape {
  /** The servers the pool holds now, for the Tools dashboard. */
  readonly listServers: Effect.Effect<readonly LeanServerInfo[]>;
  /** Close the file at its server and open it again with fresh contents. */
  restartFile(filePath: string, run: LeanRun): Effect.Effect<void, LeanFailed>;
  /**
   * Ask the file's server, once Lean has elaborated the file, what `kind`
   * shows at the 0-based position (`LEAN_INSPECTIONS`). An answer with no
   * data fails too.
   */
  inspect<K extends LeanInspection>(
    kind: K,
    filePath: string,
    line: number,
    column: number,
    run: LeanRun,
  ): Effect.Effect<LeanInspectionReply<K>, LeanFailed>;
  fetchDiagnosticsForFile(
    file: string,
    run: LeanRun,
  ): Effect.Effect<FetchDiagnosticsResult, LeanFailed>;
  executeProjectCommand(
    command: LeanProjectCommand,
    run: LeanRun,
  ): Effect.Effect<void, LeanFailed>;
}

/**
 * The Lean 4 plugin's process layer (`lean4` in `./plugin`). A Lean tool
 * reads it with `yield* LeanLanguageServices`, served by the step that
 * pinned the plugin; the plugin's availability probe reads it while the
 * layer is up.
 */
export class LeanLanguageServices extends Context.Service<
  LeanLanguageServices,
  LeanLanguageServicesShape
>()('@texra-ai/texra/tools/LeanLanguageServices') {}
