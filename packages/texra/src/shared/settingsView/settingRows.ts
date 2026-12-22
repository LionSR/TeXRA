/**
 * What TeXRA's settings UIs read off a catalog row: the enum choices a
 * dropdown lists, the bounds a number widget takes, what typed text means and
 * whether the row needs an open project. Plain functions of a row, so the
 * extension webview, the desktop renderer and the CLI `/config` panel render
 * the same choices.
 */
import { Predicate, Schema, SchemaAST } from 'effect';

import type { SettingRow } from '@texra-ai/worldline/schemas';

/**
 * Enum option values for a setting, read off its `Schema.Literals(...)` AST (a
 * union whose members are all string literals) rather than restated on the
 * row, or `undefined` for non-enum settings. The schema stays the single
 * source of the allowed values; only the per-value copy (`choices`) is
 * editorial.
 */
export function settingEnumOptions(
  entry: SettingRow,
): readonly string[] | undefined {
  const ast = SchemaAST.toType(entry.schema.ast);
  if (!SchemaAST.isUnion(ast)) return undefined;
  const values: string[] = [];
  for (const member of ast.types) {
    if (!SchemaAST.isLiteral(member) || typeof member.literal !== 'string') {
      return undefined;
    }
    values.push(member.literal);
  }
  return values;
}

/**
 * The bounds a number row's schema holds (`Schema.isBetween` and its
 * relatives), read back from its JSON Schema, so a number widget states
 * neither. A nullable number row's bounds are those of its number member.
 */
export function settingNumberBounds(entry: SettingRow): {
  readonly min?: number;
  readonly max?: number;
} {
  const { schema } = Schema.toJsonSchemaDocument(Schema.toType(entry.schema));
  const members: readonly unknown[] = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : [schema];
  const numeric = members.find(
    (member): member is Readonly<Record<string, unknown>> =>
      Predicate.isObject(member) &&
      (member.type === 'integer' || member.type === 'number'),
  );
  return {
    ...(typeof numeric?.minimum === 'number' && { min: numeric.minimum }),
    ...(typeof numeric?.maximum === 'number' && { max: numeric.maximum }),
  };
}

/** What a scalar row's value is, read off its schema, or `undefined` for any
 *  other shape. A nullable row (`NullOr`) reads as its value. */
export function settingValueKind(
  entry: SettingRow,
): 'boolean' | 'number' | 'string' | undefined {
  // The schema's node is its value side, the row's default attached as its
  // stored form, so the node names what the value is.
  const node = entry.schema.ast;
  const valueNode = SchemaAST.isUnion(node)
    ? node.types.find((member) => !SchemaAST.isNull(member))
    : node;
  switch (valueNode?._tag) {
    case 'Boolean':
      return 'boolean';
    case 'Number':
      return 'number';
    case 'String':
      return 'string';
    default:
      return undefined;
  }
}

/** The value text typed into a row's field stands for: trimmed, `null` (the
 *  row's default) when blank, and a number where the row holds one. The row's
 *  schema decides whether the value is allowed, where it is written. */
export function settingTextValue(
  entry: SettingRow,
  raw: string,
): string | number | null {
  const text = raw.trim();
  if (text === '') return null;
  const parsed = Number(text);
  return settingValueKind(entry) === 'number' && Number.isFinite(parsed)
    ? parsed
    : text;
}

/** Whether a row is written for one project: to its own file, or to this
 *  user's file for it. With no project folder open it has no value to
 *  change. */
export const isProjectSetting = (entry: SettingRow): boolean =>
  entry.configTarget !== 'global';

interface SettingEnumChoice {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
}

/** Enum values paired with the row's copy for each, for settings UIs. */
export function settingEnumChoices(
  entry: SettingRow,
): readonly SettingEnumChoice[] | undefined {
  return settingEnumOptions(entry)?.map((value) => {
    const copy = entry.choices?.[value];
    return {
      value,
      label: copy?.label ?? value,
      ...(copy?.description !== undefined && {
        description: copy.description,
      }),
    };
  });
}
