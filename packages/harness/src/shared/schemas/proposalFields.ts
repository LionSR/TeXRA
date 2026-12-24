import { Schema, Struct } from 'effect';

import { AgentConfigSchema } from './agentConfig';
import { FileFieldsSchema } from './fileFields';

export const BaseProposalFieldsSchema = Schema.Struct({
  // What the proposed run will record: its name, system text and tools,
  // and its working directory. Named in full by every proposal: no launch
  // default applies.
  ...Struct.pick(AgentConfigSchema.fields, [
    'label',
    'system',
    'tools',
    'workingDirectory',
  ]),
  model: Schema.String,
  instruction: Schema.String,
  /**
   * The script whose `subagent` calls one request approves together: its
   * title, its source, and the calls it had issued when it asked. The
   * proposal's other fields are its first `subagent` call's.
   */
  script: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        title: Schema.NullOr(Schema.String),
        source: Schema.String,
        calls: Schema.Array(
          Schema.Struct({ toolName: Schema.String, preview: Schema.String }),
        ),
      }),
    ),
  ),
});

/** A program's files and its arguments (`options`, as the program reads
 *  them; the harness reads nothing inside); a chat delegation has no
 *  arguments. */
export const TaskProposalFieldsSchema = FileFieldsSchema.mapFields(
  Struct.assign({
    options: Schema.optional(
      Schema.NullOr(Schema.Record(Schema.String, Schema.Json)),
    ),
  }),
);

/** A program's arguments, one short text each, as every approval surface
 *  lists them: a switch that is on by its name alone, any other with its
 *  value. A chat delegation has none. */
export function proposalOptionFlags(data: {
  readonly options?: Readonly<Record<string, unknown>> | null;
}): string[] {
  return Object.entries(data.options ?? {}).map(([key, value]) =>
    value === true
      ? key
      : `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
  );
}

/** File fields shape consumed by {@link getProposalFileGroups} — the helper
 *  behind every proposal file list (tool-row model, ProposalRequestPanel,
 *  CLI AgentProposal modal, approval summaries). */
export interface ProposalFileFields {
  readonly inputFiles?: readonly string[];
  readonly contextFiles?: readonly string[];
  readonly mediaFiles?: readonly string[];
}

/** One labeled list of a proposal's files. */
export interface ProposalFileGroup {
  label: string;
  files: readonly string[];
}

/** A proposal's input, context and media files as the labeled groups
 *  every surface lists. */
export function getProposalFileGroups(
  data: ProposalFileFields,
): ProposalFileGroup[] {
  return [
    { label: 'Input', files: data.inputFiles ?? [] },
    { label: 'Context', files: data.contextFiles ?? [] },
    { label: 'Media', files: data.mediaFiles ?? [] },
  ].filter((g) => g.files.length > 0);
}
