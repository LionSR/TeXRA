import { Result } from 'effect';
import * as CommandLine from 'effect/process/CommandLine';

import {
  CLI_COMPLETION_SHELLS,
  MODEL_COMMAND,
  MODEL_LISTING,
  commandKey,
  completionFlagTokens,
  valueFlagTokens,
  type CompletionCommand,
  type CompletionFlag,
} from './completionCommandTree';

/** A word of the script; the command tree's names hold no NUL to fail on. */
const shellWord = (word: string): string =>
  Result.getOrThrow(CommandLine.quote(word));

/** `COMPREPLY` filled from a word list, itself a word of the script. */
const wordReply = (words: string): string =>
  `COMPREPLY=( $(compgen -W ${words} -- "$cur") )`;

/** The statement that completes a flag's value. */
function valueReply({ value }: CompletionFlag): string {
  switch (value.kind) {
    case 'choice':
      return wordReply(shellWord(value.values.join(' ')));
    case 'model':
      return wordReply('"$(_texra_models)"');
    case 'file':
      return '_texra_compgen_files "$cur"';
    case 'directory':
      return '_texra_compgen_dirs "$cur"';
    default:
      return 'COMPREPLY=()';
  }
}

/** One case for each spelling of a flag that takes a value. */
function flagValueCases(commands: readonly CompletionCommand[]): string {
  const cases = new Map<string, string>();
  for (const flag of commands.flatMap((command) => command.flags)) {
    if (flag.value.kind === 'none') continue;
    cases.set(completionFlagTokens(flag).join('|'), valueReply(flag));
  }
  return [...cases]
    .map(([tokens, reply]) => `${tokens}) ${reply}; return ;;`)
    .join('\n    ');
}

/** The commands whose argument the script completes, with their words. */
function positionalCompletionBlocks(): string {
  return Object.entries({
    [MODEL_COMMAND]: '"$(_texra_models)"',
    completion: shellWord(CLI_COMPLETION_SHELLS.join(' ')),
  })
    .map(
      ([commandPath, words]) =>
        `  if [[ "$path" == '${commandPath}' && "$cur" != -* ]]; then
    ${wordReply(words)}
    return
  fi`,
    )
    .join('\n\n');
}

function commandCaseBlock(command: CompletionCommand): string {
  const key = commandKey(command.path);
  const subcommands = command.subcommands.join(' ');
  const flags = command.flags.flatMap(completionFlagTokens).join(' ');
  return `${shellWord(key)}) subcommands=${shellWord(subcommands)}; flags=${shellWord(flags)} ;;`;
}

export function bashCompletion(commands: readonly CompletionCommand[]): string {
  const valueFlagPattern =
    valueFlagTokens(commands).join('|') || '--_texra_no_value_flags_';
  const allCommandPaths = commands
    .map((command) => commandKey(command.path))
    .filter((path) => path.length > 0);
  return `# bash completion for texra
_texra_models() {
  [[ "\${TEXRA_COMPLETION_DYNAMIC:-1}" == "0" ]] && return
  ${MODEL_LISTING}
}

_texra_compgen_files() {
  local candidate
  COMPREPLY=()
  while IFS= read -r candidate; do
    COMPREPLY+=("$candidate")
  done < <(compgen -f -- "$1")
  compopt -o filenames 2>/dev/null || true
}

_texra_compgen_dirs() {
  local candidate
  COMPREPLY=()
  while IFS= read -r candidate; do
    COMPREPLY+=("$candidate")
  done < <(compgen -d -- "$1")
  compopt -o filenames 2>/dev/null || true
}

_texra_completion_path() {
  local i=1 path="" token next
  while (( i < COMP_CWORD )); do
    token="\${COMP_WORDS[i]}"
    case "$token" in
      ${valueFlagPattern})
        # Readline splits \`--flag=value\` into three words.
        [[ "\${COMP_WORDS[i+1]}" == "=" ]] && ((i++))
        ((i+=2)); continue ;;
      --*=*|-*) ((i++)); continue ;;
    esac
    next="$token"
    [[ -n "$path" ]] && next="$path $token"
    case " ${allCommandPaths.join(' ')} " in
      *" $next "*) path="$next"; ((i++)); continue ;;
    esac
    break
  done
  printf '%s' "$path"
}

_texra() {
  local cur prev path subcommands flags
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  # Readline splits \`--flag=value\` at the \`=\`: the flag is the word
  # before it, and a lone \`=\` is a value not yet begun.
  if [[ "$cur" == "=" ]]; then
    cur=""
  elif [[ "$prev" == "=" ]] && (( COMP_CWORD >= 2 )); then
    prev="\${COMP_WORDS[COMP_CWORD-2]}"
  fi

  case "$prev" in
    ${flagValueCases(commands)}
  esac

  path="$(_texra_completion_path)"
  case "$path" in
    ${commands.map(commandCaseBlock).join('\n    ')}
  esac

${positionalCompletionBlocks()}

  if [[ "$cur" == -* ]]; then
    COMPREPLY=( $(compgen -W "$flags" -- "$cur") )
  else
    COMPREPLY=( $(compgen -W "$subcommands $flags" -- "$cur") )
  fi
}

complete -F _texra texra
`;
}
