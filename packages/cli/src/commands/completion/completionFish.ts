import {
  CLI_COMPLETION_SHELLS,
  MODEL_COMMAND,
  MODEL_LISTING,
  type CompletionCommand,
} from './completionCommandTree';

/** The models as candidates, unless TEXRA_COMPLETION_DYNAMIC says not to run
 *  `texra`; quoted, as `-a` takes them. */
const MODEL_CANDIDATES = `'(test "$TEXRA_COMPLETION_DYNAMIC" != 0; and ${fishEscape(MODEL_LISTING)})'`;

function fishEscape(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

function fishCompleteLine(parts: readonly string[]): string {
  return `complete -c texra ${parts.join(' ')}`;
}

function fishDescription(description: string): string[] {
  return description ? [`-d '${fishEscape(description)}'`] : [];
}

function fishCondition(path: readonly string[]): string {
  if (path.length === 0) return "-n '__fish_use_subcommand'";
  const pathCondition = path
    .map((command) => `__fish_seen_subcommand_from ${fishEscape(command)}`)
    .join('; and ');
  return `-n '${pathCondition}'`;
}

export function fishCompletion(commands: readonly CompletionCommand[]): string {
  const lines = ['# fish completion for texra'];
  const root = commands.find((command) => command.path.length === 0);
  const commandDescriptions = new Map(
    commands.map((command) => [command.path.join(' '), command.description]),
  );
  const subcommandDescription = (
    parentPath: readonly string[],
    subcommand: string,
  ): string =>
    commandDescriptions.get([...parentPath, subcommand].join(' ')) ?? '';

  for (const subcommand of root?.subcommands ?? []) {
    lines.push(
      fishCompleteLine([
        "-n '__fish_use_subcommand'",
        `-a '${fishEscape(subcommand)}'`,
        ...fishDescription(subcommandDescription([], subcommand)),
      ]),
    );
  }
  for (const command of commands) {
    const condition = fishCondition(command.path);
    for (const flag of command.flags) {
      const base = [condition, `-l '${fishEscape(flag.name)}'`];
      for (const alias of flag.aliases) {
        base.push(`-s '${fishEscape(alias)}'`);
      }
      if (flag.value.kind !== 'none') base.push('-r');
      if (flag.value.kind === 'choice') {
        base.push(`-a '${fishEscape(flag.value.values.join(' '))}'`);
      }
      if (flag.value.kind === 'model') base.push(`-a ${MODEL_CANDIDATES}`);
      base.push(...fishDescription(flag.description));
      lines.push(fishCompleteLine(base));
    }
    for (const subcommand of command.subcommands) {
      if (command.path.length === 0) continue;
      lines.push(
        fishCompleteLine([
          condition,
          `-a '${fishEscape(subcommand)}'`,
          ...fishDescription(subcommandDescription(command.path, subcommand)),
        ]),
      );
    }
  }
  lines.push(
    fishCompleteLine([
      "-n '__fish_seen_subcommand_from completion'",
      `-a '${CLI_COMPLETION_SHELLS.join(' ')}'`,
    ]),
  );
  lines.push(
    fishCompleteLine([
      fishCondition(MODEL_COMMAND.split(' ')),
      `-a ${MODEL_CANDIDATES}`,
    ]),
  );
  return `${lines.join('\n')}\n`;
}
