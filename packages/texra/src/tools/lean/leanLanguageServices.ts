/**
 * The Lean tools' language services: the `lake env lean --server` pool in
 * `./direct/leanServerPool`, served as the Lean 4 plugin's process layer.
 */

import { Context, type Effect, type Result, type Scope } from 'effect';

import type { LeanServerInfo } from './leanServerInfo';
import type {
  LeanFailed,
  LeanInspection,
  LeanInspectionReply,
  LeanProjectCommand,
  FetchDiagnosticsResult,
} from './leanTypes';

/**
 * The pool's operations, each run once by the native tool dispatcher. The
 * file and project operations fail with `LeanFailed`, whose message the tool
 * reports as its failure; `inspect` answers its failure as a `Result`.
 *
 * Every call requires the `Scope` the resources it starts stay held in: the
 * calling tool provides its run's scope, so a server the pool starts for a
 * run stays up until the run ends.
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
  restartFile(filePath: string): Effect.Effect<void, LeanFailed, Scope.Scope>;
  /**
   * Ask the file's server, once Lean has elaborated the file, what `kind`
   * shows at the 0-based position (`LEAN_INSPECTIONS`). A failure, or an
   * answer with no data, is the result's message.
   */
  inspect<K extends LeanInspection>(
    kind: K,
    filePath: string,
    line: number,
    column: number,
  ): Effect.Effect<
    Result.Result<LeanInspectionReply<K>, string>,
    never,
    Scope.Scope
  >;
  fetchDiagnosticsForFile(
    file: string,
  ): Effect.Effect<FetchDiagnosticsResult, LeanFailed, Scope.Scope>;
  executeProjectCommand(
    command: LeanProjectCommand,
  ): Effect.Effect<void, LeanFailed, Scope.Scope>;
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
