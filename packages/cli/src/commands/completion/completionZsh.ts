import { Result } from 'effect';
import * as CommandLine from 'effect/process/CommandLine';

import {
  CLI_COMPLETION_SHELLS,
  DYNAMIC_VALUE_FLAG_SOURCES,
  POSITIONAL_COMPLETION_SOURCES,
  allCompletionSources,
  commandKey,
  completionFlagTokens,
  completionSourceListing,
  valueFlagTokens,
  type CompletionCommand,
  type CompletionFlag,
} from './completionCommandTree';

/** Words of the script; the command tree's names hold no NUL to fail on. */
const shellWords = (words: readonly string[]): string =>
  words.map((word) => Result.getOrThrow(CommandLine.quote(word))).join(' ');

function zshFlagValueSuffix(flag: CompletionFlag): string {
  const { value } = flag;
  if (value.kind === 'choice') return `: :(${value.values.join(' ')})`;
  if (value.kind === 'none') return '';
  const dynamicSource = DYNAMIC_VALUE_FLAG_SOURCES[flag.name];
  if (dynamicSource) return `:${flag.name}:($(${dynamicSource.shellFunction}))`;
  if (value.kind === 'file') return ':file:_files';
  if (value.kind === 'directory') return ':directory:_directories';
  return ':value:';
}

/** Positional specs for the source-backed paths, plus the fixed shell list. */
function positionalSpecs(): Readonly<Record<string, string>> {
  const specs: Record<string, string> = {
    completion: `1:shell:(${CLI_COMPLETION_SHELLS.join(' ')})`,
  };
  for (const [commandPath, source] of Object.entries(
    POSITIONAL_COMPLETION_SOURCES,
  )) {
    specs[commandPath] = `1:model:($(${source.shellFunction}))`;
  }
  return specs;
}

function dynamicSourceFunctions(): string {
  return allCompletionSources()
    .map(
      (source) =>
        `${source.shellFunction}() {
  [[ "\${TEXRA_COMPLETION_DYNAMIC:-1}" == "0" ]] && return
  ${completionSourceListing(source)}
}`,
    )
    .join('\n\n');
}

function zshFlagSpec(flag: CompletionFlag): string[] {
  const suffix = zshFlagValueSuffix(flag);
  return completionFlagTokens(flag).map(
    (name) =>
      `${flag.repeatable ? '*' : ''}${name}[${flag.description}]${suffix}`,
  );
}

export function zshCompletion(commands: readonly CompletionCommand[]): string {
  const root = commands.find((command) => command.path.length === 0);
  const specsByPath = positionalSpecs();
  const pathCases = commands
    .filter((command) => command.path.length > 0)
    .map((command) => {
      const key = commandKey(command.path);
      const subs = command.subcommands.length
        ? `_values 'subcommands' ${shellWords(command.subcommands)}`
        : 'true';
      const positionalSpec = specsByPath[key];
      const specs = [
        ...command.flags.flatMap(zshFlagSpec),
        ...(positionalSpec ? [positionalSpec] : []),
      ];
      const args = specs.length ? `_arguments ${shellWords(specs)}` : 'true';
      return `${shellWords([key])}) ${subs}; ${args} ;;`;
    })
    .join('\n    ');
  const commandKeys = commands
    .filter((command) => command.path.length > 0)
    .map((command) => shellWords([commandKey(command.path)]));
  const rootSpecs = [
    ...(root?.flags ?? []).flatMap(zshFlagSpec),
    `1:command:(${(root?.subcommands ?? []).join(' ')})`,
  ];
  return `#compdef texra

${dynamicSourceFunctions()}

_texra() {
  # Not \`path\`: in zsh that name is tied to $PATH, so a local of it would
  # hide \`texra\` and \`awk\` from the dynamic completion helpers.
  # The longest command the finished words name; the word being completed
  # is not one of them.
  local command_path="" next i=2 last=1
  while (( i < CURRENT )); do
    case "\${words[i]}" in
      ${valueFlagTokens(commands).join('|')}) (( i += 2 )); continue ;;
      -*) (( i++ )); continue ;;
    esac
    next="\${command_path:+$command_path }\${words[i]}"
    case "$next" in
      ${commandKeys.join('|')}) command_path="$next"; last=$i; (( i++ )) ;;
      *) break ;;
    esac
  done
  # \`_arguments\` counts positions from the word after \`words[1]\`, so what
  # stands before the command's last word is dropped first.
  shift $(( last - 1 )) words
  (( CURRENT -= last - 1 ))

  case "$command_path" in
    ${pathCases}
    *) _arguments ${shellWords(rootSpecs)} ;;
  esac
}

_texra "$@"
`;
}
