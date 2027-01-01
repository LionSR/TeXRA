/**
 * The agents installed plugins contribute: Claude Code subagent files
 * (`agents/<name>.md`, YAML frontmatter with `name`, `description` and
 * `tools`, the body its system prompt), named `<plugin>:<name>`: what the
 * `subagent` tool starts by name. The harness defines no agent format of its
 * own; each file is read here, at the boundary, and nowhere else.
 */
// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Predicate, Result, Schema } from 'effect';

// Local imports - common
import {
  enabledPluginSources,
  type LoadablePlugin,
} from '@common/plugins/pluginTrust';
import { readFrontmatter } from '@common/parsing/frontmatterFence';
import {
  CLAUDE_COUNTERPART_TOOLS,
  harnessToolOfClaudeTool,
} from '@tools/claudeTools';
import { withLogChannel } from '@logger/effectLog';
import {
  type DelegationTargets,
  qualifiedName,
  splitQualifiedName,
  ToolError,
} from '@shared/schemas';
import { MCP_TOOL_PREFIX } from '@shared/tools/toolDisplayName';
import { sha256 } from '@utils/core/idHash';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { readNormalizedFile } from '@utils/files/fsDurability';
import { collapseWhitespace } from '@utils/text/stringUtils';

/** An installed plugin's agent, as its file gives it. */
interface PluginAgent {
  /** `<plugin>:<name>`. */
  readonly name: string;
  readonly revision: string;
  readonly description: string | undefined;
  readonly system: string;
  /** The tools it names; absent when it names none and takes the
   *  counterparts of Claude Code's own tools instead. */
  readonly tools?: readonly string[];
}

const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;

/** A subagent's frontmatter; `tools` is a comma-separated list or a list. */
const SubagentFrontmatterSchema = Schema.Struct({
  name: Schema.optional(Schema.Trim.check(Schema.isPattern(AGENT_NAME))),
  description: Schema.optional(Schema.String),
  tools: Schema.optional(
    Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  ),
});

/** Read the agent and the names of any tools it declares that the
 *  harness has no counterpart for. */
const readPluginAgent = Effect.fn('pluginAgents.read')(function* (
  file: string,
  { record, trust }: LoadablePlugin,
) {
  const content = yield* readNormalizedFile(
    yield* FileSystem.FileSystem,
    file,
  ).pipe(
    Effect.mapError((error) => new ToolError(error.message, { cause: error })),
  );
  const read = readFrontmatter(content);
  if (read.kind !== 'ok')
    return yield* new ToolError(
      `${file} must start with YAML frontmatter (---).`,
    );
  const parsed = Result.flatMap(
    read.frontmatter,
    Schema.decodeUnknownResult(SubagentFrontmatterSchema),
  );
  if (Result.isFailure(parsed))
    return yield* new ToolError(`${file}: ${toErrorMessage(parsed.failure)}`);
  const systemPrompt = read.body;
  if (!systemPrompt)
    return yield* new ToolError(`${file} has no system prompt.`);
  const declared =
    parsed.success.tools === undefined
      ? undefined
      : [parsed.success.tools]
          .flat()
          .flatMap((entry) => entry.split(','))
          .map((entry) => entry.trim())
          .filter(Boolean);
  const mapped = (declared ?? []).map((tool) =>
    tool.startsWith(MCP_TOOL_PREFIX) ? tool : harnessToolOfClaudeTool(tool),
  );
  // Naming only tools the harness lacks must not read as naming none, which
  // would widen the agent to everything it inherits.
  if (
    declared !== undefined &&
    declared.length > 0 &&
    mapped.every((t) => t === undefined)
  )
    return yield* new ToolError(
      `${file} names only tools this build does not have (${declared.join(', ')}).`,
    );
  // A file that gives no name is named by its file, under the rule a given
  // name is held to.
  const name = parsed.success.name ?? path.basename(file, '.md');
  if (!AGENT_NAME.test(name))
    return yield* new ToolError(
      `${file}: an agent's name is letters, digits, "_" and "-", starting with a letter or digit; give it one as \`name\` in the frontmatter.`,
    );
  const entry = {
    name: qualifiedName(record.name, name),
    description: parsed.success.description,
    system: systemPrompt,
    ...(declared === undefined || declared.length === 0
      ? {}
      : { tools: [...new Set(mapped.filter(Predicate.isNotUndefined))] }),
  };
  return {
    // The file is read separately from the trust check. Bind the offer to
    // both the trusted plugin and the definition this read actually gave us.
    entry: { ...entry, revision: sha256({ trust, entry }) },
    dropped: (declared ?? []).filter((_, index) => mapped[index] === undefined),
  };
});

/**
 * The agents of `loadable`, installed plugins that load (enabled, and
 * trusted as they are), and the files that did not read: no entry, logged,
 * and returned so a launch that misses one names why. A tool a file names
 * that the harness has no counterpart for is dropped and logged.
 */
const pluginAgentsOf = Effect.fn('pluginAgents.of')(function* (
  loadable: readonly LoadablePlugin[],
) {
  const entries: PluginAgent[] = [];
  const issues: { readonly path: string; readonly message: string }[] = [];
  // The files are read concurrently, then recorded in their listed order.
  const reads = yield* Effect.forEach(
    loadable.flatMap((source) =>
      source.plugin.agents.map((relative) => ({
        file: path.join(source.record.path, relative),
        source,
      })),
    ),
    ({ file, source }) =>
      Effect.map(Effect.result(readPluginAgent(file, source)), (read) => ({
        file,
        read,
      })),
    { concurrency: 8 },
  );
  for (const { file, read } of reads) {
    if (Result.isFailure(read)) {
      yield* Effect.logWarning(
        `Plugin agent ${file} is not loaded: ${read.failure.message}`,
      ).pipe(withLogChannel('pluginAgents'));
      issues.push({ path: file, message: read.failure.message });
      continue;
    }
    const { entry, dropped } = read.success;
    if (dropped.length > 0)
      yield* Effect.logWarning(
        `Agent ${entry.name} names tools this build does not have, which it is not offered: ${dropped.join(', ')}.`,
      ).pipe(withLogChannel('pluginAgents'));
    entries.push(entry);
  }
  return { entries, issues };
});

/** The display fields and the revision a step holds for dispatch.
 *  The child's system text stays out of the parent prompt. */
export const offeredPluginAgents = Effect.fn('pluginAgents.offered')(function* (
  installed: readonly LoadablePlugin[],
) {
  const { entries } = yield* pluginAgentsOf(installed);
  return entries.map((entry) => ({
    name: entry.name,
    revision: entry.revision,
    // A blank line in a description would read as the end of the list.
    description: collapseWhitespace(entry.description || 'No description'),
    tools: [...(entry.tools ?? [])],
  }));
});

/**
 * The installed plugin's agent `name` (`<plugin>:<name>`) as a launch runs
 * it: its plugin loads now, and its system text and tools are read from its
 * file, with the scope the child's config records (`toolScope`). One that
 * names its tools gets exactly those. One that names none inherits, as a
 * Claude Code subagent does: the counterparts of the standard file, shell
 * and web tools, and the injected and installed plugins' tools at each of
 * its steps, wherever it runs.
 */
export const pluginAgent = Effect.fn('pluginAgent')(function* (
  name: string,
  offered: DelegationTargets['agents'],
) {
  const qualified = splitQualifiedName(name);
  if (qualified === undefined)
    return yield* new ToolError(
      `'${name}' is not an installed plugin's agent (those are named <plugin>:<name>). Write the child with \`system\` and \`tools\` instead.`,
    );
  // Only the calling step can offer a name. A live lookup can withdraw it.
  const target = offered.find((agent) => agent.name === name);
  if (target === undefined)
    return yield* new ToolError(
      `Agent '${name}' is not available in this step. Offered agents: ${offered.map((agent) => agent.name).join(', ') || 'none'}.`,
    );
  const enabled = yield* enabledPluginSources;
  if ('issue' in enabled) {
    yield* Effect.logWarning(enabled.issue).pipe(
      withLogChannel('pluginAgents'),
    );
    return yield* new ToolError(`Agent ${name} does not run: ${enabled.issue}`);
  }
  const owner = enabled.sources.find(
    (source) => source.name === qualified.plugin,
  );
  if (owner === undefined)
    return yield* new ToolError(
      `Agent ${name} does not run: plugin ${qualified.plugin} is not installed or not enabled.`,
    );
  const loaded = yield* owner.load;
  if (Result.isFailure(loaded))
    return yield* new ToolError(
      `Agent ${name} does not run: ${loaded.failure.reason}`,
    );
  const { entries, issues } = yield* pluginAgentsOf([loaded.success]);
  const entry = entries.find((agent) => agent.name === name);
  if (entry === undefined) {
    const issue = issues.find(
      ({ path: file }) => path.basename(file, '.md') === qualified.name,
    );
    return yield* new ToolError(
      `Agent '${name}' is no longer available.${issue ? ` ${issue.message}` : ''}`,
    );
  }
  if (entry.revision !== target.revision)
    return yield* new ToolError(
      `Agent '${name}' does not match the revision offered in this step. Try again on the next step.`,
    );
  return {
    agent: {
      label: entry.name,
      system: entry.system,
      tools: entry.tools ?? CLAUDE_COUNTERPART_TOOLS,
      toolScope:
        entry.tools === undefined
          ? ('topLevel' as const)
          : ('declared' as const),
    },
    revision: entry.revision,
  };
});
