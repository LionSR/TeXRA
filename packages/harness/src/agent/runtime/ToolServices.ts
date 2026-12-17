// Third-party imports
import type { Scope } from 'effect';

// Local imports
import type { ToolContext } from '@tools/core/ToolTypes';
import type { PlatformServices } from '@platform/processRuntime';
import type { StorageFs, WorkspaceFs } from '@platform/rootedFs';
import type { ToolAvailability } from '@tools/toolAvailabilityService';
import type { ToolRegistry } from '@tools/toolTable';
import type { PlanQuotas } from './modelAccess/planQuotas';

/**
 * What a run's program requires of the process: the platform services every
 * process serves, the plugin table its offered tools are
 * rebuilt from, each workspace's last dependency probe and what is known of
 * each plan's quota. The composition's tool catalog (`ToolCatalog`) is not among
 * them: no run names it.
 */
export type RunServices =
  | PlatformServices
  | PlanQuotas
  | ToolRegistry
  | ToolAvailability;

/** Every tool reads its call through `ToolContext`, with the process's
 *  services and the session's rooted filesystems. Only built-ins reach
 *  the session itself or the call's place in its run (`RunCall`). */
export type PluginToolServices =
  | RunServices
  | ToolContext
  | WorkspaceFs
  | StorageFs
  | Scope.Scope;
