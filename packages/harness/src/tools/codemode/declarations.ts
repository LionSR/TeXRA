/**
 * Tools as TypeScript, the way a `script` sees them: `name(args: T):
 * Promise<ToolOutput>` (or the type of the value the tool declares it
 * resolves to, rendered from its `returns` schema), with `T` rendered from
 * the JSON Schema the tool's
 * input schema converts to (`convertToolSchema` before the flattening a wire
 * declaration needs, so a discriminated union stays a union of its
 * branches, and a field with a default is an optional input). The short
 * form is the one the `script` description inlines: the description's first
 * sentence as a doc comment and no field descriptions. The full form is what
 * `describeTool` returns: the whole description, a doc comment per field.
 */
import {
  Array as Arr,
  Function,
  Predicate,
  Record as EffectRecord,
  Schema as S,
} from 'effect';

import {
  fieldsOf,
  inputSchema,
  mapSubschemas,
  resolveRef,
} from '@tools/core/toolSchema';
import type { ToolDefinition } from '@shared/schemas';
import { firstSentence } from '@utils/text/stringUtils';

type Schema = Record<string, unknown>;

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const INDENT = '  ';

const docComment = (text: string, indent: string): string[] => {
  const lines = text.trim().replaceAll('*/', '*\\/').split(/\r?\n/);
  if (lines[0] === '') return [];
  return lines.length === 1
    ? [`${indent}/** ${lines[0]} */`]
    : [
        `${indent}/**`,
        ...lines.map((line) => `${indent} *${line === '' ? '' : ` ${line}`}`),
        `${indent} */`,
      ];
};

const union = (types: readonly string[]): string => {
  const unique = [...new Set(types)];
  if (unique.includes('unknown')) return 'unknown';
  return unique.length === 0 ? 'never' : unique.join(' | ');
};

/** A JSON Schema as a TypeScript type; `full` spreads objects one field per
 *  line, each under its description. */
function typeOf(
  schema: unknown,
  root: Schema,
  full: boolean,
  indent: string,
  resolving: ReadonlySet<string> = new Set(),
): string {
  if (!Predicate.isObject(schema))
    return schema === false ? 'never' : 'unknown';
  const recur = (inner: unknown, at = indent) =>
    typeOf(inner, root, full, at, resolving);
  const branches = (variants: readonly unknown[]): string => {
    const spread =
      full &&
      variants.some(
        (variant) =>
          Predicate.isObject(variant) && Predicate.isObject(variant.properties),
      );
    if (!spread) return union(variants.map((variant) => recur(variant)));
    // One object branch per line, its description as its doc comment.
    return variants
      .map((variant) => {
        const doc =
          Predicate.isObject(variant) && typeof variant.description === 'string'
            ? docComment(variant.description, indent).join('\n') + '\n'
            : '';
        return `\n${doc}${indent}| ${recur(variant)}`;
      })
      .join('');
  };
  if (typeof schema.$ref === 'string') {
    const ref = schema.$ref;
    const target = resolveRef(root, ref);
    return target === undefined || resolving.has(ref)
      ? 'unknown'
      : typeOf(target, root, full, indent, new Set([...resolving, ref]));
  }
  if ('const' in schema) return JSON.stringify(schema.const);
  if (Arr.isArray(schema.enum))
    return union(schema.enum.map((value) => JSON.stringify(value)));
  const { anyOf, oneOf, allOf, ...own } = schema;
  const variants = anyOf ?? oneOf;
  if (Arr.isArray(variants) || Arr.isArray(allOf)) {
    const declared = fieldsOf(own).properties;
    // A part that only requires fields the object declares ("give `id` or
    // `text`") shows those fields, required.
    const partOf = (part: unknown): unknown =>
      Predicate.isObject(part) &&
      part.properties === undefined &&
      Arr.isArray(part.required)
        ? {
            ...part,
            properties: EffectRecord.filter(declared, (_, name) =>
              fieldsOf(part).required.has(name),
            ),
          }
        : part;
    const types = [
      // A bare `object` beside its parts says nothing they do not.
      own.type === 'object' && own.properties === undefined
        ? 'unknown'
        : recur(own),
      Arr.isArray(variants) ? branches(variants.map(partOf)) : 'unknown',
      ...(Arr.isArray(allOf) ? allOf.map((part) => recur(partOf(part))) : []),
    ].filter((type) => type !== 'unknown');
    if (types.length < 2) return types[0] ?? 'unknown';
    // `&` binds tighter than `|`, so a part that holds a union is wrapped.
    return types
      .map((type) => (type.includes('|') ? `(${type})` : type))
      .join(' & ');
  }
  if (Arr.isArray(schema.type))
    return union(schema.type.map((type) => recur({ ...schema, type })));
  switch (schema.type) {
    case 'string':
    case 'boolean':
    case 'null':
      return schema.type;
    case 'number':
    case 'integer':
      return 'number';
    case 'array': {
      if (Arr.isArray(schema.prefixItems))
        return `[${schema.prefixItems.map((item) => recur(item)).join(', ')}]`;
      const item = recur(schema.items);
      return /^[\w"]+$/.test(item) ? `${item}[]` : `Array<${item}>`;
    }
  }
  if (schema.type !== 'object' && !Predicate.isObject(schema.properties))
    return 'unknown';
  const { properties, required } = fieldsOf(schema);
  const extra = schema.additionalProperties;
  const fields = Object.entries(properties).map(([name, property]) => {
    const key = IDENTIFIER.test(name) ? name : JSON.stringify(name);
    const head = `${key}${required.has(name) ? '' : '?'}: `;
    if (!full) return `${head}${recur(property)}`;
    const inner = `${indent}${INDENT}`;
    const notes = Predicate.isObject(property)
      ? [
          typeof property.description === 'string' ? property.description : '',
          'default' in property
            ? `Default: ${JSON.stringify(property.default)}.`
            : '',
        ].filter((note) => note !== '')
      : [];
    return [
      ...docComment(notes.join(' '), inner),
      `${inner}${head}${recur(property, inner)};`,
    ].join('\n');
  });
  // A loose object's open index says nothing a script needs: only a typed
  // one, or a record with no named fields, is declared.
  if (
    fields.length === 0
      ? extra !== false
      : Predicate.isObject(extra) && !EffectRecord.isEmptyRecord(extra)
  )
    fields.push(
      `${full ? `${indent}${INDENT}` : ''}[key: string]: ${recur(extra)}${full ? ';' : ''}`,
    );
  if (fields.length === 0) return '{}';
  return full
    ? `{\n${fields.join('\n')}\n${indent}}`
    : `{ ${fields.join('; ')} }`;
}

// A schema fixes its encoded input and return type, so those are memoized
// by the schema. A definition's name, wording, positional argument and raw
// JSON parameters are its own, and are read from the definition given.
const parametersOf = Function.memoize(
  (schema: NonNullable<ToolDefinition['schema']>) =>
    inputSchema({ schema }) ?? {},
);
const returnType = Function.memoize(
  (schema: NonNullable<ToolDefinition['returns']>) => {
    const { schema: result, definitions } = S.toJsonSchemaDocument(schema);
    const root = { ...result, $defs: definitions };
    return typeOf(root, root, false, '');
  },
);

function signatureTypes({ schema, parameters, returns }: ToolDefinition) {
  const input = schema === undefined ? parameters : parametersOf(schema);
  return {
    root: Predicate.isObject(input) ? input : {},
    output: returns === undefined ? 'ToolOutput' : returnType(returns),
  };
}

/** Property names and descriptions, at every subschema. */
const schemaText = (schema: unknown): string[] => {
  if (!Predicate.isObject(schema)) return [];
  const text =
    typeof schema.description === 'string' ? [schema.description] : [];
  mapSubschemas(schema, (child, keyword, name) => {
    if (keyword === 'properties' && name !== undefined) text.push(name);
    text.push(...schemaText(child));
    return child;
  });
  return text;
};

const indexedFields = Function.memoize(
  (schema: NonNullable<ToolDefinition['schema']>) =>
    schemaText(parametersOf(schema)).join(' '),
);

/** The field names and descriptions that a script can search. */
export const parameterText = ({ schema, parameters }: ToolDefinition) =>
  schema === undefined
    ? schemaText(parameters).join(' ')
    : indexedFields(schema);

/**
 * One tool as a member of `tools`. The short form leads with the
 * description's first sentence; the full form with all of it, and documents
 * each field.
 */
export function declarationOf(
  definition: ToolDefinition,
  full: boolean,
  indent = '',
): string {
  const { root, output } = signatureTypes(definition);
  const args = typeOf(root, root, full, indent);
  const name = IDENTIFIER.test(definition.name)
    ? definition.name
    : JSON.stringify(definition.name);
  const description = full
    ? definition.description
    : firstSentence(definition.description);
  return [
    ...docComment(description, indent),
    `${indent}${name}(args: ${args}): Promise<${output}>;`,
  ].join('\n');
}

/** Show a positional call once, preserving each branch's required options. */
export function globalDeclarationOf(
  definition: ToolDefinition,
  positional: string,
): string {
  const { root, output } = signatureTypes(definition);
  const variants = root.anyOf ?? root.oneOf;
  const branches = (Arr.isArray(variants) ? variants : [root])
    .filter(Predicate.isObject)
    .map((schema) => ({ schema, ...fieldsOf(schema) }));
  const first = union(
    branches.map(({ properties }) =>
      typeOf(properties[positional], root, false, ''),
    ),
  );
  const optional = branches.some(({ required }) =>
    [...required].every((key) => key === positional),
  );
  const firstOptional = branches.some(({ required }) => required.size === 0);
  const args = union(
    branches.map(({ schema, properties }) =>
      typeOf(
        {
          ...schema,
          properties: EffectRecord.remove(properties, positional),
        },
        root,
        false,
        '',
      ),
    ),
  );
  return [
    ...docComment(firstSentence(definition.description), ''),
    `declare function ${definition.name}(${positional}${firstOptional ? '?' : ''}: ${first}, opts${optional ? '?' : ''}: ${args}): Promise<${output}>;`,
  ].join('\n');
}
