import type { Schema } from 'effect';

import type { ToolCard } from './toolCard';

/** What a tool states about itself: its name, and what the model and the transcript read of it. */
export interface ToolDefinition {
  /** Name of the tool or function */
  readonly name: string;
  /** What the tool does, as the model reads it */
  readonly description: string;
  /** An MCP server's tool's input, as JSON Schema the server lists; every
   *  other tool has a {@link schema}. */
  readonly parameters?: { readonly [key: string]: unknown };
  /**
   * The tool's input schema (`defineTool`'s), from which the provider
   * converters derive JSON Schema per request.
   */
  readonly schema?: Schema.Codec<unknown, unknown>;
  /**
   * The schema of the `value` a script's call of the tool resolves to in
   * place of `ToolOutput` (`{ output, summary }`), whose encoded form types
   * what the tool's `execute` may return as its value. The script's
   * declaration of the tool renders it.
   */
  readonly returns?: Schema.Top;
  /**
   * The card a call states from its input as `schema` decoded it
   * (`ToolUseLog.card`), in place of the sections the transcript derives
   * from the tool's name. What a plugin's tool shows that the harness knows
   * nothing of.
   */
  readonly card?: (input: unknown) => ToolCard | undefined;
}
