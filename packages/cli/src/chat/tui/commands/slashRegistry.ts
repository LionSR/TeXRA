// A chat's slash command table, built from its commands' list.

import { createContext, useContext } from 'react';

import { API_KEY_PATTERN_SOURCE } from '@texra-ai/llm';
import { typoDistance } from './editDistance';

import type {
  SlashCommandContext,
  SlashCommandEffect,
} from './handlers/slashContext';

/** Help-screen grouping. */
export type SlashCommandCategory = 'session' | 'configuration' | 'account';

/** A structured-form component renders inline when the user picks a slash
 *  command that declares one (e.g. `/login`). A form commits its selection
 *  through its own effect; `onDone` only gives the slot up, on success or on
 *  cancel alike. */
export interface SlashFormProps {
  readonly onDone: () => void;
  readonly onPersist?: () => void;
  readonly echoOnPersist: boolean;
  readonly availableRows: number;
}

interface SlashCommandBase {
  /** Command name without the leading `/`. */
  readonly name: string;
  readonly description: string;
  /** Optional alias list for autocomplete (matches both `name` and aliases). */
  readonly aliases?: readonly string[];
  /** Where the command appears in the grouped `/help` listing. */
  readonly category: SlashCommandCategory;
  /** Echo the typed line to the scrollback when the command runs (a form
   *  echoes it when it persists); a failure echoes it either way. */
  readonly echo?: true;
  /** Additional exact remainders that open the canonical form. */
  readonly formRemainders?: readonly string[];
  /**
   * Keep the raw command line out of transcripts and persistent input history.
   * Use for commands whose remainder could contain a credential even when the
   * command normally collects that value through a structured form.
   */
  readonly redactInput?: boolean;
}

/**
 * Run the command. The trimmed remainder is empty for a bare `/name`; a
 * command that also declares a form only reaches its handler with a
 * remainder the form does not claim.
 */
type SlashHandler = (
  remainder: string,
  context: SlashCommandContext,
) => SlashCommandEffect;

/**
 * Canonical structured form: opened when the remainder is empty (or matches
 * `formRemainders`), and mounted instead of routing through the input when
 * the command is picked from the palette.
 */
type SlashForm = React.ComponentType<SlashFormProps>;

/** A slash command runs a handler, opens a form, or both; a command with no
 *  handler opens its form whatever the remainder. */
export type SlashCommand = SlashCommandBase &
  (
    | { readonly handler: SlashHandler; readonly formComponent?: SlashForm }
    | { readonly handler?: undefined; readonly formComponent: SlashForm }
  );

export type SlashPickIntent = 'complete' | 'submit';

/**
 * A chat's slash commands, in their listed order, with the lookups the
 * dispatcher, the palette and the redaction checks run over them.
 */
export interface SlashCommands {
  readonly list: readonly SlashCommand[];
  readonly find: (nameOrAlias: string) => SlashCommand | undefined;
  /**
   * Commands whose name or an alias starts with `prefix` — the palette's
   * first tier, and the only tier safe to auto-run on a submit the user never
   * previewed (e.g. a pasted chunk ending in a newline).
   */
  readonly prefix: (prefix: string) => readonly SlashCommand[];
  /**
   * Commands matching `prefix`, case-insensitively and in listed order.
   * Prefix matches (on name or alias) win; when there are none, falls back to
   * substring matches (`/odel` still finds `/model`), and finally to the
   * closest typo suggestion (`/hlp` → `/help`) so the palette recovers from
   * mistypes instead of going blank. The fallback tiers are for the palette,
   * where the user sees the match before Enter runs it.
   */
  readonly match: (prefix: string) => readonly SlashCommand[];
  /**
   * Best "did you mean" candidate for a mistyped command name: the command
   * (matching by name or alias) within the shared typo threshold, closest
   * first, alphabetical on ties.
   */
  readonly suggest: (nameOrAlias: string) => SlashCommand | undefined;
  /** Recognize a protected command even when punctuation makes parsing fail. */
  readonly findRedacted: (text: string) => SlashCommand | undefined;
  /**
   * Whether a slash-shaped input may contain data that must not be retained.
   * Unknown commands with arguments fail closed: a misspelled secret-bearing
   * command must not place its argument in the transcript or input history.
   */
  readonly shouldRedact: (text: string) => boolean;
}

/**
 * The slash commands of `list`, in its order. A name or alias claimed twice
 * is a wiring bug and throws.
 */
export function slashCommands(list: readonly SlashCommand[]): SlashCommands {
  const claimed = new Map<string, SlashCommand>();
  for (const command of list) {
    // A command may repeat its own name as an alias (case aside); only a
    // second command addressing the same token is a collision.
    const names = [command.name, ...(command.aliases ?? [])];
    for (const candidate of new Set(names.map((name) => name.toLowerCase()))) {
      const owner = claimed.get(candidate);
      if (owner !== undefined) {
        throw new Error(
          `Slash command /${candidate} is claimed by both /${owner.name} and /${command.name}`,
        );
      }
      claimed.set(candidate, command);
    }
  }

  const find = (nameOrAlias: string) => claimed.get(nameOrAlias.toLowerCase());
  const matching = (accept: (name: string) => boolean) => {
    const matches = new Set<SlashCommand>();
    for (const [name, command] of claimed) {
      if (accept(name)) matches.add(command);
    }
    return [...matches];
  };
  const prefix = (query: string) => {
    const lower = query.toLowerCase();
    return matching((name) => name.startsWith(lower));
  };

  const suggest = (nameOrAlias: string): SlashCommand | undefined => {
    const token = nameOrAlias.toLowerCase();
    let best: string | undefined;
    let nearest = Infinity;
    for (const candidate of claimed.keys()) {
      const distance = typoDistance(token, candidate);
      if (
        distance !== undefined &&
        (distance < nearest ||
          (distance === nearest && best !== undefined && candidate < best))
      ) {
        best = candidate;
        nearest = distance;
      }
    }
    return best === undefined ? undefined : claimed.get(best);
  };

  const redactedCommandForToken = (token: string): SlashCommand | undefined => {
    const exact = find(token);
    if (exact !== undefined)
      return exact.redactInput === true ? exact : undefined;

    const suggestion = suggest(token);
    if (suggestion?.redactInput === true) return suggestion;

    const normalized = token.replace(/^(?:api|set)-?/u, '');
    const variants = normalized === token ? [token] : [token, normalized];
    for (const [candidate, command] of claimed) {
      if (
        command.redactInput &&
        variants.some(
          (variant) =>
            variant === candidate ||
            isAdjacentTransposition(variant, candidate) ||
            hasConcatenatedCredentialPrefix(variant, candidate),
        )
      )
        return command;
    }
    return undefined;
  };

  const findRedacted = (text: string): SlashCommand | undefined => {
    const token = /^\/([\w-]+)/u.exec(text)?.[1]?.toLowerCase();
    return token ? redactedCommandForToken(token) : undefined;
  };

  return {
    list,
    find,
    prefix,
    match: (query) => {
      const lower = query.toLowerCase();
      const prefixMatches = prefix(query);
      if (prefixMatches.length > 0 || !lower) return prefixMatches;

      const substringMatches = matching((name) => name.includes(lower));
      if (substringMatches.length > 0) return substringMatches;

      const suggestion = suggest(lower);
      return suggestion ? [suggestion] : [];
    },
    suggest,
    findRedacted,
    shouldRedact: (text) => {
      if (findRedacted(text) !== undefined) return true;

      const parsed = parseSlashInput(text);
      if (parsed === undefined) return false;

      const registered = find(parsed.name);
      if (registered !== undefined) return registered.redactInput === true;
      if (parsed.remainder.trim().length > 0) return true;
      const lower = parsed.name.toLowerCase();
      for (const [name, command] of claimed) {
        if (
          command.redactInput &&
          lower.length > name.length &&
          lower.startsWith(name)
        )
          return true;
      }
      return false;
    },
  };
}

function isAdjacentTransposition(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  const mismatches = [...left].flatMap((character, index) =>
    character === right[index] ? [] : [index],
  );
  if (mismatches.length !== 2) return false;
  const [first, second] = mismatches;
  return (
    second === first + 1 &&
    left[first] === right[second] &&
    left[second] === right[first]
  );
}

/** A provider key or a GitHub token at the start of a string. The input is
 *  lowercased before it is checked, hence the `i`. */
const LEADING_CREDENTIAL = new RegExp(
  `^(?:gh[pousr]_|${API_KEY_PATTERN_SOURCE})`,
  'iu',
);

function hasConcatenatedCredentialPrefix(
  token: string,
  commandName: string,
): boolean {
  return (
    token.startsWith(commandName) &&
    LEADING_CREDENTIAL.test(token.slice(commandName.length))
  );
}

const SlashContext = createContext<SlashCommandContext | undefined>(undefined);

/** Hands the chat's slash context, its commands among it, to the input bar
 * and the commands' forms. */
export const SlashContextProvider = SlashContext.Provider;

/** The slash context of the chat this component renders in. */
export function useSlashContext(): SlashCommandContext {
  const context = useContext(SlashContext);
  if (context === undefined) {
    throw new Error('No slash context: render under SlashContextProvider.');
  }
  return context;
}

/**
 * Parse a `"/cmd remainder"` input into `{ name, remainder }`.
 * Returns `undefined` if `text` is not a slash command. Only command-shaped
 * tokens qualify: command names are plain identifiers (letters, digits, `_`,
 * `-`), so a leading token with any other character — `/Users/me/figure.pdf`,
 * `/notes.txt`, `/3.14` — is a pasted path or message that must reach the
 * agent instead of dying as "Unknown command". Command-shaped near-misses
 * (`/hlp`) still parse so the typo suggestion can catch them, and the empty
 * name (bare `/`) still parses so the palette opens.
 */
export function parseSlashInput(
  text: string,
): { name: string; remainder: string } | undefined {
  if (!text.startsWith('/')) return undefined;
  const body = text.slice(1);
  const ws = body.search(/\s/);
  const name = ws === -1 ? body : body.slice(0, ws);
  if (!/^[\w-]*$/.test(name)) return undefined;
  return { name, remainder: ws === -1 ? '' : body.slice(ws + 1) };
}
