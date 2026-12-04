// A plugin's Claude Code hooks configuration, read as the reference writes
// it (https://code.claude.com/docs/en/hooks): the `hooks.json` events, their
// matchers and command handlers. What a hook reads and prints is
// `./hookProtocol`'s; the tool names a matcher sees are `@tools/claudeTools`'s.

// Third-party imports
import { Number as Num, Schema } from 'effect';

// Local imports - shared contracts
import {
  PositiveFiniteSchema,
  SUPPORTED_HOOK_EVENTS,
  type HookEvent,
} from '@shared/schemas';
import { formatResultCount } from '@utils/text/stringUtils';

const isSupportedEvent = (event: string): event is HookEvent =>
  SUPPORTED_HOOK_EVENTS.some((supported) => supported === event);

/** One handler as the reference declares it; the fields the harness does not
 *  read are stripped. */
const HookHandlerSchema = Schema.Struct({
  type: Schema.String,
  command: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Array(Schema.String)),
  timeout: Schema.optional(PositiveFiniteSchema),
  async: Schema.optional(Schema.Boolean),
  asyncRewake: Schema.optional(Schema.Boolean),
  shell: Schema.optional(Schema.String),
  /** Accepted, not evaluated: the hook runs for every call its matcher
   *  matches, which the reference allows when it cannot tell what a command
   *  runs. */
  if: Schema.optional(Schema.String),
});

const MatcherGroupSchema = Schema.Struct({
  matcher: Schema.optional(Schema.String),
  hooks: Schema.Array(HookHandlerSchema),
});

/** The events map: event name to its matcher groups. */
const HookEventsSchema = Schema.Record(
  Schema.String,
  Schema.Array(MatcherGroupSchema),
);

/** A hooks file (`hooks/hooks.json`, or a path the manifest names), or the
 *  manifest's inline `hooks` object: the events under `hooks`, optionally
 *  beside a `description`. */
export const HooksConfigSchema = Schema.Struct({
  description: Schema.optional(Schema.String),
  hooks: HookEventsSchema,
});
type HooksConfig = typeof HooksConfigSchema.Type;

/** One command hook the harness runs: its event, matcher and command as the
 *  plugin wrote them, placeholders unexpanded. */
export interface ConfiguredHook {
  /** Its position in the plugin's configuration: `<source>/<event>/<group>/<handler>`. */
  readonly id: string;
  readonly event: HookEvent;
  readonly matcher: string | undefined;
  readonly command: string;
  /** Present: exec form, no shell. Absent: shell form (`sh -c`). */
  readonly args: readonly string[] | undefined;
  readonly timeoutSeconds: number;
}

/** The reference's default timeouts for a command hook, in seconds. */
const defaultTimeout = (event: HookEvent) =>
  event === 'UserPromptSubmit' ? 30 : 600;

/** An exact matcher: only letters, digits, `_`, `-`, spaces, `,` and `|`. */
const EXACT_MATCHER = /^[\w\s,|-]+$/;

/**
 * The command hooks of one configuration `source` (a file or the manifest)
 * that the harness runs, and one line for each entry it does not: an event
 * the harness does not run, a handler type other than `command`, an `async` or
 * PowerShell hook, a matcher that is not a valid regular expression.
 */
export function configuredHooks(source: string, config: HooksConfig) {
  const hooks: ConfiguredHook[] = [];
  const unsupported: string[] = [];
  for (const [event, groups] of Object.entries(config.hooks)) {
    if (!isSupportedEvent(event)) {
      const count = Num.sumAll(groups.map((group) => group.hooks.length));
      unsupported.push(
        `${event}: ${formatResultCount(count, 'hook')}, an event this build does not run`,
      );
      continue;
    }
    for (const [g, group] of groups.entries()) {
      const matcher = group.matcher;
      if (
        matcher !== undefined &&
        matcher !== '' &&
        matcher !== '*' &&
        !EXACT_MATCHER.test(matcher) &&
        !isRegExp(matcher)
      ) {
        unsupported.push(
          `${event} matcher "${matcher}": not a valid regular expression`,
        );
        continue;
      }
      for (const [h, handler] of group.hooks.entries()) {
        const where = `${event}${matcher ? ` (${matcher})` : ''}`;
        let refused: string | null = null;
        if (handler.type !== 'command')
          refused = `a ${handler.type} hook; only command hooks run`;
        else if (handler.command === undefined || handler.command === '')
          refused = 'a command hook with no command';
        else if (handler.async === true || handler.asyncRewake === true)
          refused = 'an async hook';
        else if (handler.shell !== undefined && handler.shell !== 'bash')
          refused = `a ${handler.shell} hook`;
        if (refused !== null || handler.command === undefined) {
          unsupported.push(`${where}: ${refused}`);
          continue;
        }
        hooks.push({
          id: `${source}/${event}/${g}/${h}`,
          event,
          matcher,
          command: handler.command,
          args: handler.args,
          timeoutSeconds: handler.timeout ?? defaultTimeout(event),
        });
      }
    }
  }
  return { hooks, unsupported };
}

const isRegExp = (pattern: string) => {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    // Reported by the caller as an unsupported matcher.
    return false;
  }
};

/**
 * Whether `matcher` selects a value named by any of `names` (a tool's
 * Claude Code name and its harness name): all when absent, empty or `*`; an
 * exact list split on `|` or `,` when it holds only simple characters; an
 * unanchored regular expression otherwise (validated when configured).
 */
export function matchesHook(
  matcher: string | undefined,
  names: readonly string[],
): boolean {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  if (EXACT_MATCHER.test(matcher)) {
    const alternatives = matcher
      .split(/[|,]/)
      .map((name) => name.trim())
      .filter((name) => name !== '');
    return names.some((name) => alternatives.includes(name));
  }
  const pattern = new RegExp(matcher);
  return names.some((name) => pattern.test(name));
}
