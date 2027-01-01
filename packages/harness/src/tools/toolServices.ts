import type { Scope } from 'effect';

import type { ToolContext } from '@tools/core/ToolTypes';
import type { PlatformServices } from '@platform/processRuntime';
import type { ToolAvailability } from '@tools/toolAvailability';
import type { ToolRegistry } from '@tools/toolTable';
import type { PlanQuotas } from '@model/planQuotas';

/**
 * What a run's program requires of the process: the platform services, the
 * plugin table its offered tools are rebuilt from, each workspace's last
 * dependency probe and what is known of each plan's quota.
 */
export type RunServices =
  | PlatformServices
  | PlanQuotas
  | ToolRegistry
  | ToolAvailability;

/** Every tool reads its call through `ToolContext`, with the process's
 *  services. Only built-ins reach the session itself or the call's place in
 *  its run (`RunCall`). */
export type PluginToolServices = RunServices | ToolContext | Scope.Scope;
