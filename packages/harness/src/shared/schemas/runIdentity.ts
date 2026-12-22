import { Schema } from 'effect';

/**
 * What kind of thing a run is, declared once at the launch site and carried
 * on `run.start`. The struct itself travels: on `run.start`, on `RunView`,
 * on child rows, and hosts add display fields beside it, never
 * re-encodings of it.
 */
export const RunIdentitySchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('agent'),
    /** The run's display name: for a child, its own in its conversation
     *  (`nameChild`), whatever agent `AgentConfig.label` says it runs. */
    agent: Schema.NonEmptyString,
    /** The external CLI driving this agent, absent for native: its
     *  registered name ("codex", "claude_code", "antigravity") for a tool
     *  call's child, and `<plugin id>:<name>` for a task started on the
     *  agent, which only that plugin resumes ({@link externalAgentOf}). */
    tool: Schema.optional(Schema.NonEmptyString),
  }),
  Schema.Struct({
    kind: Schema.Literal('process'),
    tool: Schema.NonEmptyString,
  }),
  /** A `script` call sent to the background: one run that runs it. */
  Schema.Struct({
    kind: Schema.Literal('script'),
    title: Schema.NonEmptyString,
  }),
]);

/** What kind of thing a run is: an agent, a process or a background
 *  script ({@link RunIdentitySchema}). */
export type RunIdentity = typeof RunIdentitySchema.Type;

/** Whether an identity denotes a native agent rather than an external CLI. */
export function isPlainAgentIdentity(
  identity: RunIdentity | null | undefined,
): boolean {
  return identity?.kind === 'agent' && identity.tool === undefined;
}

/** The registered name an agent identity's `tool` carries, and the plugin
 *  when it names one. */
export function externalAgentOf(tool: string): {
  readonly plugin: string | undefined;
  readonly name: string;
} {
  const cut = tool.lastIndexOf(':');
  return {
    plugin: cut < 0 ? undefined : tool.slice(0, cut),
    name: tool.slice(cut + 1),
  };
}

/** Whether the harness's own loop drives the run, so a resume can continue
 *  it: a native agent's or a background script's. A process or an external CLI
 *  drives its own run. */
export function isLoopDriven(identity: RunIdentity): boolean {
  return isPlainAgentIdentity(identity) || identity.kind === 'script';
}

/** The identity's display name — what a listing row or tab label leads with. */
export function runIdentityName(id: RunIdentity): string {
  switch (id.kind) {
    case 'agent':
      return id.agent;
    case 'process':
      return id.tool;
    case 'script':
      return id.title;
  }
}

/** What a task started, by the kind of its run: the noun a count of them
 *  takes, in the order a summary lists them. */
export const NESTED_NOUNS = Object.freeze({
  agent: 'agent',
  process: 'command',
  script: 'script',
} as const satisfies Record<RunIdentity['kind'], string>);

/**
 * A child belongs to a task in this listing. Once its parent is removed,
 * a surviving child becomes a top-level task.
 */
export const isChildRun = (
  run: { readonly parentId: string | null } | undefined,
): run is { readonly parentId: string } => run?.parentId != null;

/** What a run is called on screen and in a rejection: the task the user
 *  started (or a run the view no longer holds), else what a task started,
 *  by the kind of its run. */
export const runNoun = (
  run:
    | { readonly parentId: string | null; readonly identity: RunIdentity }
    | undefined,
): string => (isChildRun(run) ? NESTED_NOUNS[run.identity.kind] : 'task');
