/**
 * What a CLI command runs over. Every command builds its own runtime from
 * the layer its program needs, and disposes it when the command ends
 * (`cliCommand`): the process services over `texraProcessLayer`, with
 * the command's {@link CliPlatform} for a command over the `--cwd` project;
 * the process services alone for the background service, which serves many
 * projects; and only the Node services and the credential store for
 * `texra clone`, which must create nothing under the storage root.
 */
import {
  Effect,
  type FileSystem,
  Layer,
  ManagedRuntime,
  type Path,
} from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import { Secrets } from '@texra-ai/worldline/plugins';
import { withForkFailureReporting } from '@texra-ai/worldline/transcript';
import {
  effectDiagnosticsLayer,
  FileSecrets,
  nodePlatformServices,
  secretsDirectory,
} from '@texra-ai/worldline/node';
import { TEXRA_CLIENT } from '@texra/shared/constants/texraClient';
import {
  texraProcessLayer,
  type TexraProcessServices,
} from '@texra/controllers/texraProcessLayer';

import type { CliContext } from './cliContext';
import { CliPlatform, type CliPlatformOptions } from './initPlatform';

/** The runtime of a command over the `--cwd` project: the process's
 *  {@link TexraProcessServices} and its {@link CliPlatform}. */
export type CliProcessRuntime = ManagedRuntime.ManagedRuntime<
  TexraProcessServices | CliPlatform,
  never
>;

/** The context fields a command's runtime is built from. */
type CliRuntimeContext = Pick<
  CliContext,
  | 'config'
  | 'cwd'
  | 'minimumLogLevel'
  | 'resourcesPath'
  | 'skillSourcePaths'
  | 'storageRoot'
  | 'version'
>;

/**
 * The process services of a command: its resources root, its `--source`
 * flags and its diagnostics floor, and `workspace`, the project whose `.env`
 * its model availability and runs read (absent for the background service,
 * which serves many projects, so a project's broken `.env` never blocks a
 * stop).
 */
export function cliProcessLayer(
  context: CliRuntimeContext,
  workspace?: string,
): Layer.Layer<TexraProcessServices> {
  return texraProcessLayer({
    name: 'cli',
    storageRoot: context.storageRoot,
    resourcesPath: context.resourcesPath,
    skillSourcePaths: context.skillSourcePaths,
    workspace,
    usageLog: { version: context.version, editorType: 'cli' },
    minimumLogLevel: context.minimumLogLevel,
  });
}

/** The runtime of a command over the `--cwd` project, with its platform. */
export function makeCliProcessRuntime(
  context: CliRuntimeContext,
  platform: CliPlatformOptions = {},
): CliProcessRuntime {
  // The platform hands its own runtime to the modules that run programs at
  // a Promise edge and disposes it when the process leaves, so it is given
  // the one being made here; it reads it only once the runtime runs.
  const runtime: CliProcessRuntime = withForkFailureReporting(
    ManagedRuntime.make(
      CliPlatform.layer(context, platform, () => runtime).pipe(
        Layer.provideMerge(cliProcessLayer(context, context.cwd)),
      ),
    ),
  );
  return runtime;
}

/**
 * What `clone` runs over: the Node file and process services, the
 * credential store and the diagnostics floor. It serves no application
 * state and reads no global record, and opening either
 * store would create the global storage directory and its database, which an
 * env-token clone on a read-only storage root must not require. Nothing in
 * such a process listens for a credential change, so the store announces
 * none.
 */
export const cliSecretsLayer = (
  context: Pick<CliContext, 'minimumLogLevel' | 'storageRoot'>,
): Layer.Layer<
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner
  | Secrets
  | SubscriptionAccounts
> =>
  Layer.mergeAll(
    nodePlatformServices,
    Secrets.layer(
      new FileSecrets(secretsDirectory(context.storageRoot), () => Effect.void),
      TEXRA_CLIENT,
    ),
    effectDiagnosticsLayer(context.minimumLogLevel),
  );
