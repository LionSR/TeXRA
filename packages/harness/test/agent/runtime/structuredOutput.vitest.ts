// Third-party imports
import { expect, it } from 'vitest';

import { normalizeStructuredOutputSchema } from '@agent/runtime/structuredOutput';

const object = (properties: unknown) => ({ type: 'object', properties });
const patterned = { type: 'string', pattern: '(a+)+$' };

it.each([
  [object({ value: patterned }), /cannot use pattern/],
  [
    object({ tuple: { type: 'array', items: [patterned] } }),
    /cannot use pattern/,
  ],
  [object({ at: { type: 'string', format: 'email' } }), /cannot use format/],
  [object({ child: { $ref: '#/$defs/x' } }), /cannot use \$ref/],
  // A sandbox schema arrives through JSON.parse, which creates an own
  // "__proto__" key; an object literal would set the prototype instead.
  [
    object(JSON.parse('{"__proto__":{"type":"string"}}')),
    /cannot declare a "__proto__" property/,
  ],
])(
  'rejects an unsafe sandbox schema before compiling it: %j',
  (schema, error) => {
    expect(() => normalizeStructuredOutputSchema(schema)).toThrow(error);
  },
);
