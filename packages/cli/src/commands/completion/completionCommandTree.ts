// Third-party imports
import { Command, Completions } from 'effect/cli';

// Local imports - CLI
import { CLI_BUILT_IN_FLAGS } from '@cli/commands/_helpers/cliCommand';

export const CLI_COMPLETION_SHELLS = Object.freeze([
  'bash',
  'zsh',
  'fish',
] as const);
export type CliCompletionShell = (typeof CLI_COMPLETION_SHELLS)[number];

export interface CompletionCommand {
  readonly path: readonly string[];
  readonly description: string;
  readonly subcommands: readonly string[];
  readonly flags: readonly CompletionFlag[];
}

export interface CompletionFlag {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly description: string;
  readonly value: CompletionFlagValue;
  /** Given more than once, so it is still offered after its first use. */
  readonly repeatable: boolean;
}

/** What follows a flag: nothing, one of a fixed set, a path, or any text. */
type CompletionFlagValue =
  | { readonly kind: 'none' }
  | { readonly kind: 'choice'; readonly values: readonly string[] }
  | { readonly kind: 'file' | 'directory' | 'value' };

/**
 * Flags whose value is a path, keyed by flag name: the shells complete
 * files or directories for them. effect/cli's path flags resolve against
 * the process directory and require the path, where TeXRA resolves against
 * `--cwd` and reads `-` as stdin, so these flags stay strings.
 */
const PATH_VALUE_FLAGS: Readonly<Record<string, 'file' | 'directory'>> =
  Object.freeze({
    cwd: 'directory',
    source: 'directory',
    input: 'file',
    context: 'file',
    'instruction-file': 'file',
  });

function completionFlagValue(
  flag: Completions.FlagDescriptor,
): CompletionFlagValue {
  if (flag.type._tag === 'Boolean') return { kind: 'none' };
  if (flag.type._tag === 'Choice' && flag.type.values.length > 0)
    return { kind: 'choice', values: flag.type.values };
  return { kind: PATH_VALUE_FLAGS[flag.name] ?? 'value' };
}

/** `--help` and `--version` as the descriptors name them. They are actions,
 *  not switches: `--no-help` shows the help too, so neither has a negated
 *  form to offer. */
const BUILT_IN_FLAG_NAMES: ReadonlySet<string> = new Set(
  Completions.fromCommand(Command.make('texra'), {
    builtIns: CLI_BUILT_IN_FLAGS,
  }).flags.map((flag) => flag.name),
);

/** A flag as the shells complete it, followed by its negated form when it
 *  is a switch that has one: a flag of its own, with no aliases. A switch
 *  that names no negation takes `--no-<name>`, as effect/cli parses it. */
function completionFlags(flag: Completions.FlagDescriptor): CompletionFlag[] {
  const description = flag.description ?? '';
  const named: CompletionFlag = {
    name: flag.name,
    aliases: flag.aliases,
    description,
    value: completionFlagValue(flag),
    repeatable: flag.repeatable === true,
  };
  if (
    flag.type._tag !== 'Boolean' ||
    flag.negation === false ||
    BUILT_IN_FLAG_NAMES.has(flag.name)
  )
    return [named];
  return [
    named,
    {
      name: flag.negation ?? `no-${flag.name}`,
      aliases: [],
      description,
      value: { kind: 'none' },
      repeatable: named.repeatable,
    },
  ];
}

/** Every spelling of a flag on the command line. */
export function completionFlagTokens(
  flag: Pick<CompletionFlag, 'name' | 'aliases'>,
): string[] {
  return [`--${flag.name}`, ...flag.aliases.map((alias) => `-${alias}`)];
}

/** Every flag spelling that takes the next word as its value, once each. */
export function valueFlagTokens(
  commands: readonly CompletionCommand[],
): string[] {
  return [
    ...new Set(
      commands.flatMap((command) =>
        command.flags
          .filter((flag) => flag.value.kind !== 'none')
          .flatMap(completionFlagTokens),
      ),
    ),
  ];
}

/** Every command of the tree, root first. effect/cli lists the global and
 *  built-in flags among each command's own. */
export function collectCommands(
  root: Command.Command.Any,
): CompletionCommand[] {
  const walk = (
    descriptor: Completions.CommandDescriptor,
    path: readonly string[],
  ): CompletionCommand[] => [
    {
      path,
      description: descriptor.description ?? '',
      subcommands: descriptor.subcommands.map((child) => child.name),
      flags: descriptor.flags.flatMap(completionFlags),
    },
    ...descriptor.subcommands.flatMap((child) =>
      walk(child, [...path, child.name]),
    ),
  ];
  return walk(
    Completions.fromCommand(root, { builtIns: CLI_BUILT_IN_FLAGS }),
    [],
  );
}

export function commandKey(path: readonly string[]): string {
  return path.join(' ');
}

/**
 * A completable resource, read at completion time from a `texra` listing
 * command whose first whitespace column holds the value. Every shell generator
 * renders these into its own syntax, so a listing command only ever changes
 * here.
 */
export interface CompletionSource {
  /** Shell function name used by the generators that declare one (bash, zsh). */
  readonly shellFunction: string;
  readonly command: string;
}

const COMPLETION_SOURCES = {
  models: {
    shellFunction: '_texra_models',
    command: 'models list --quiet',
  },
} as const satisfies Record<string, CompletionSource>;

/**
 * Positional completions backed by a dynamic listing source, keyed by the
 * space-joined command path whose Nth argument (e.g. `texra models show <model>`) is
 * completed against the source. Every shell generator renders this into its own
 * syntax, so a positional source only ever changes here.
 */
export const POSITIONAL_COMPLETION_SOURCES: Readonly<
  Record<string, CompletionSource>
> = Object.freeze({
  'models show': COMPLETION_SOURCES.models,
});

/**
 * Dynamic flag-value completions, keyed by flag name. `--model`/`-m`
 * completes its value from a listing source; generators with a
 * dynamic-value mechanism (bash, zsh, fish) derive their flag cases from this,
 * so a new dynamic-value flag is not silently absent in one shell.
 */
export const DYNAMIC_VALUE_FLAG_SOURCES: Readonly<
  Record<string, CompletionSource>
> = Object.freeze({
  model: COMPLETION_SOURCES.models,
});

/**
 * Each dynamic-value flag the tree carries with its listing source, in the
 * order of {@link DYNAMIC_VALUE_FLAG_SOURCES}: the first command's flag of a
 * name stands for every command's.
 */
export function dynamicValueFlags(
  commands: readonly CompletionCommand[],
): { readonly flag: CompletionFlag; readonly source: CompletionSource }[] {
  const flags = commands.flatMap((command) => command.flags);
  return Object.entries(DYNAMIC_VALUE_FLAG_SOURCES).flatMap(
    ([name, source]) => {
      const flag = flags.find((candidate) => candidate.name === name);
      return flag === undefined ? [] : [{ flag, source }];
    },
  );
}

/** Every dynamic listing source, for the generators that emit each function. */
export function allCompletionSources(): CompletionSource[] {
  return Object.values(COMPLETION_SOURCES);
}

/** The listing pipeline a shell function body runs, shared by bash and zsh. */
export function completionSourceListing(source: CompletionSource): string {
  return `texra ${source.command} 2>/dev/null | awk '{print $1}'`;
}
