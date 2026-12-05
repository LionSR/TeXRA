/**
 * The Lean tools' language services: the `lake env lean --server` pool in
 * `./direct/leanServerPool`, served as the Lean 4 plugin's process layer.
 */

import { Context, type Effect, type Result, type Scope } from 'effect';

import type { LeanServerInfo } from './leanServerInfo';
import type {
  LeanFileUnreadable,
  LeanInspection,
  LeanInspectionReply,
  LeanProjectCommand,
  LeanProjectCommandError,
  LeanStartError,
  LeanUnavailable,
  FetchDiagnosticsResult,
} from './leanTypes';

/**
 * The pool's operations, each run once by the native tool dispatcher. Each
 * fails with the tags in `./leanTypes`: the file calls with
 * `LeanUnavailable` or `LeanFileUnreadable`, whose cause the tool reports,
 * a project command with `LeanProjectCommandError` or the `LeanStartError`
 * of a root it restarted or ran `lake` on.
 *
 * Every call requires the `Scope` the resources it starts stay held in: the
 * calling tool provides its run's scope, so a server the pool starts for a
 * run stays up until the run ends.
 *
 * Every file parameter is an absolute path: the calling tool resolves the
 * model's input against the run's working directory (`leanFilePath` in
 * `LspTools.ts`) before the call, so the pool never re-resolves.
 */
interface LeanLanguageServicesShape {
  /** The servers the pool holds now, for the Tools dashboard. */
  readonly listServers: Effect.Effect<readonly LeanServerInfo[]>;
  /** Close the file at its server and open it again with fresh contents. */
  restartFile(
    filePath: string,
  ): Effect.Effect<void, LeanFileUnreadable | LeanUnavailable, Scope.Scope>;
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
  ): Effect.Effect<
    FetchDiagnosticsResult,
    LeanUnavailable | LeanFileUnreadable,
    Scope.Scope
  >;
  executeProjectCommand(
    command: LeanProjectCommand,
  ): Effect.Effect<void, LeanProjectCommandError | LeanStartError, Scope.Scope>;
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
