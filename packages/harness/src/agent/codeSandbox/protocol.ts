// What passes between the code sandbox and the thread a script runs on. Every
// guest value crosses as JSON text, so neither side ever holds the other's
// objects. Between two threads, each side decodes what it receives with these
// schemas, once, at the message boundary.

import { Schema } from 'effect';
// Not the schema index: each script's worker evaluates all this file imports.
import {
  NonNegativeIntSchema,
  PositiveFiniteSchema,
} from '@shared/schemas/nonNegativeInt';

/** One script, and all its realm is made of. */
const ScriptInputSchema = Schema.Struct({
  source: Schema.String,
  /** Names the realm installs as `tools.<name>(args)`. */
  tools: Schema.Array(Schema.String),
  /** The tools that are also global functions, each with the field its
   *  first argument fills: `name(first, opts)` issues the tool's own op,
   *  `{ ...opts, [field]: first }`. */
  toolGlobals: Schema.Record(Schema.String, Schema.String),
  /** Names the realm installs as global functions: `name(...args)` issues
   *  an op named `name()` whose input is the argument list. */
  globals: Schema.Array(Schema.String),
  /** Text the realm installs as the frozen global `inputs`, by name. */
  inputs: Schema.Record(Schema.String, Schema.String),
  /** The modules the script may import, source by specifier. */
  modules: Schema.Record(Schema.String, Schema.String),
  cpuBudgetMs: PositiveFiniteSchema,
});
export type ScriptInput = typeof ScriptInputSchema.Type;

/** What a worker is started with. */
export const WorkerInputSchema = Schema.Struct({
  script: ScriptInputSchema,
  heapBytes: PositiveFiniteSchema,
  /** The QuickJS module the host compiled once, shared with every worker. */
  wasm: Schema.instanceOf(WebAssembly.Module),
  /** One Int32 the host sets to preempt guest code that never yields. */
  interrupt: Schema.instanceOf(SharedArrayBuffer),
});
export type WorkerInput = typeof WorkerInputSchema.Type;

/** One result, delivered to the realm in the order the host chooses. */
export const ResultMessageSchema = Schema.Union([
  Schema.Struct({
    seq: NonNegativeIntSchema,
    ok: Schema.Literal(true),
    /** JSON text of the value; absent resolves the guest's promise with undefined. */
    json: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    seq: NonNegativeIntSchema,
    ok: Schema.Literal(false),
    name: Schema.String,
    message: Schema.String,
  }),
]);
export type ResultMessage = typeof ResultMessageSchema.Type;

/** JSON text from the realm, parsed into the value it encodes. */
const JsonText = Schema.fromJsonString(Schema.Unknown);

const IssuedOpSchema = Schema.Struct({
  /** Issue order inside the realm, from 0. */
  seq: NonNegativeIntSchema,
  name: Schema.String,
  /** The guest's argument, as JSON text on the wire. */
  input: JsonText,
  /** The title of the guest's latest `section()` call when it issued this. */
  section: Schema.NullOr(Schema.String),
});

/** What a script's throw carries, as it is read off the realm and the host
 *  reports it. */
export const ThrownFields = Object.freeze({
  name: Schema.String,
  message: Schema.String,
  stack: Schema.optional(Schema.String),
});

const ScriptEndSchema = Schema.Union([
  Schema.TaggedStruct('Returned', {
    value: Schema.optional(JsonText),
  }),
  Schema.TaggedStruct('Threw', ThrownFields),
  Schema.TaggedStruct('SyntaxError', {
    message: Schema.String,
  }),
  Schema.TaggedStruct('CpuExhausted', {}),
  Schema.TaggedStruct('MemoryExhausted', {}),
]);
export type ScriptEnd = typeof ScriptEndSchema.Type;

/**
 * What one step reports: the ops the guest issued while the job queue
 * drained, in issue order, the tail of the lines it logged (and how many
 * earlier ones the tail dropped), and how it ended if it did.
 */
export const StepReportSchema = Schema.Struct({
  ops: Schema.Array(IssuedOpSchema),
  logs: Schema.Array(Schema.String),
  logsDropped: NonNegativeIntSchema,
  end: Schema.optional(ScriptEndSchema),
});
export type StepReport = typeof StepReportSchema.Type;
/** A report as the realm writes it, with guest values still JSON text. */
export type StepReportWire = typeof StepReportSchema.Encoded;
