/**
 * The entries of the tool catalog (`ToolCatalog`): each tool with
 * the identity a step records and a call is checked against, and the digests
 * that identity is made of.
 */
// Third-party imports
import { Predicate, Schema } from 'effect';
import { JsonObjectSchema, type TurnRequest } from '@texra-ai/llm';

// Local imports - agent runtime
import type { ITool } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import { convertToolSchema, mapSubschemas } from '@tools/core/toolSchema';
import type { ToolDefinition } from '@shared/schemas';
import { sha256 } from '@utils/core/idHash';

type ToolDefinitions = NonNullable<TurnRequest['tools']>;

/** A JSON value frozen through every level. */
const deepFrozen = <T>(value: T): T => {
  if (Predicate.isObject(value) && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFrozen(child);
    Object.freeze(value);
  }
  return value;
};

/** One tool in the catalog, with the identity a step records. */
export interface ToolEntry {
  readonly tool: ITool<Error, PluginToolServices>;
  /** The provider declaration and its address, stable for this entry.
   *  A step that supplies its own description replaces both together. */
  readonly declaration: ToolDefinitions[number];
  readonly shown: string;
  /** The contributing plugin's id. */
  readonly plugin: string;
  /** The plugin's revision, which rows record: `builtin` for a built-in
   *  plugin (each tool's digest covers its schema); for a native one the
   *  trust digest the process loaded it at; for an MCP server a digest of
   *  its spec and of its env values' keyed digest, stable across restarts,
   *  changed by an edit, and unreadable back to a value. */
  readonly revision: string;
  /** The tool's identity: sha256 over its name and input schema, every
   *  description left out. A call runs only while its tool still has it. */
  readonly digest: string;
}

/** What a run's hold found: the configuration problems the read found,
 *  each configured plugin by id with why it offers no tools, if so, and the
 *  tools of those that do, which the run's steps offer beside the rest. */
export interface HeldPlugins {
  readonly warnings: readonly string[];
  readonly loaded: ReadonlyMap<string, string | undefined>;
  readonly entries: ReadonlyMap<string, ToolEntry>;
}

/**
 * A JSON Schema node with `description` dropped at every schema position:
 * its identity apart from its wording, which a tool's digest covers. It
 * walks keywords, not keys: a property named `description` stays, and
 * `enum`/`const`/`default` values are data and are not entered.
 */
function withoutSchemaDescriptions(node: unknown): unknown {
  if (!Predicate.isObject(node)) return node;
  const { description: _dropped, ...rest } = node;
  return mapSubschemas(rest, withoutSchemaDescriptions);
}

// A native plugin and a run-scoped tool can be pinned at many steps. Only
// the immutable definition owns these values. Eligibility, revision and
// the implementation come from the current registration.
const declarations = new WeakMap<
  ToolDefinition,
  Pick<ToolEntry, 'declaration' | 'shown' | 'digest'>
>();
const readParameters = Schema.decodeUnknownSync(JsonObjectSchema);

/**
 * Register the tool's identity once. The declaration a step shows can
 * change without invalidating a call the model already made.
 */
export const toolEntry = (
  plugin: string,
  tool: ToolEntry['tool'],
  revision: string,
): ToolEntry => {
  const { definition } = tool;
  let declared = declarations.get(definition);
  if (declared === undefined) {
    const parameters = readParameters(
      convertToolSchema(definition) ?? { type: 'object', properties: {} },
    );
    const declaration = deepFrozen({
      name: definition.name,
      description: definition.description ?? '',
      // A raw schema can share nested values with the plugin.
      parameters:
        definition.schema === undefined
          ? structuredClone(parameters)
          : parameters,
    });
    declared = {
      declaration,
      shown: sha256(declaration),
      digest: sha256({
        name: definition.name,
        parameters: withoutSchemaDescriptions(parameters),
      }),
    };
    declarations.set(definition, declared);
  }
  return { tool, plugin, revision, ...declared };
};

/** A plugin's tools as catalog entries under one revision. */
export const entriesOf = (
  plugin: string,
  tools: Iterable<ITool<Error, PluginToolServices>>,
  revision = 'builtin',
): ReadonlyMap<string, ToolEntry> =>
  new Map(
    [...tools].map((tool) => [
      tool.definition.name,
      toolEntry(plugin, tool, revision),
    ]),
  );

/**
 * One catalog of the owners' entries, in order: each owner's tools all or
 * none, so a name another owner already holds refuses the later owner
 * loudly (its warning) and never overwrites the first.
 */
export function mergeEntries(
  owners: readonly (readonly [string, ReadonlyMap<string, ToolEntry>])[],
): {
  readonly entries: ReadonlyMap<string, ToolEntry>;
  readonly warnings: readonly string[];
} {
  const entries = new Map<string, ToolEntry>();
  const warnings: string[] = [];
  for (const [owner, own] of owners) {
    const [taken] = [...own.keys()].flatMap((name) => {
      const holder = entries.get(name);
      return holder === undefined ? [] : [{ name, holder }];
    });
    if (taken === undefined) for (const entry of own) entries.set(...entry);
    else
      warnings.push(
        `${owner} was not loaded: it contributes "${taken.name}", which ${taken.holder.plugin} already contributes.`,
      );
  }
  return { entries, warnings };
}
