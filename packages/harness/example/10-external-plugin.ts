/**
 * Example 10 — Local notes survive a failed sync service and the
 * removal and restoration of the package that reads them.
 *
 * `acme-notes` is its own npm package (`acme-notes/`, packed and installed
 * beside the harness): a tool, a script module, a program over that module
 * and a versioned fact kind, all over the public entries. It ships no agent:
 * the run that uses it is the embedder's own, written inline.
 *
 * 1. The embedder lists `acme-notes` and enables a local `note-sync` plugin.
 *    Sync interrupts its own startup. Its warning appears in the trace.
 *    The run's script can still import `builtIn:notes`, which
 *    calls the plugin's tool, whose result states a `note` fact on the run.
 * 2. Reopens the store without the plugin. The exported trace
 *    still holds the fact, as written: its plugin, kind, version, run and
 *    commit, its value, and why it is not interpreted (`unavailable`). A
 *    resume of the run is refused as `pluginUnavailable`, naming the plugin,
 *    and the run listing shows the same reason.
 * 3. Reopens with the plugin again: the same fact reads interpreted, its
 *    value unchanged, and the run resumes with a message queued for it. Its
 *    script starts the package's `notes` program by name
 *    (`program('notes', { args })`): a child run that asks no model, whose
 *    module calls the tool, so the next note is a fact of the program's run,
 *    and whose return is the script's result.
 */
// Node imports
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Public SDK and plugin
import { Effect, Layer, Option, Schema, Stream } from 'effect';
import { Sessions, type LocalSession } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import {
  RunIdSchema,
  runViewOf,
  type RunId,
} from '@texra-ai/worldline/schemas';
import { InstalledPlugins } from '@texra-ai/worldline/host';
import { nodePlatformServices } from '@texra-ai/worldline/node';
import { acmeNotes, NoteSchema } from 'acme-notes';

// Local imports
import {
  EXAMPLE_CLIENT,
  makeExampleWorkspace,
  scriptReturnsOf,
} from './_support.ts';

const CODE = `
const { add } = await import('builtIn:notes');
return await add('Lemma 2 needs a citation.');`;
const FIRST = { text: 'Lemma 2 needs a citation.' };
const SECOND = { text: 'Section 3 is done.' };
const PROGRAM_CODE = `
const { runId, structured } = await program('notes', { args: { notes: [${JSON.stringify(SECOND.text)}] } });
return { runId, kept: structured };`;
/** The embedder's run: the package ships tools and a program, no agent. */
const NOTE_TAKER = {
  label: 'note_taker',
  system: 'Keep notes on the draft with a script.',
  tools: ['script', 'program', 'note_add'],
};

const turns = [
  {
    expect: 'Note the draft.',
    toolCalls: [{ name: 'script', input: { code: CODE } }],
  },
  { expect: 'The script returned', text: 'Noted.' },
  {
    expect: 'Add a second note.',
    toolCalls: [
      {
        name: 'script',
        input: { code: PROGRAM_CODE },
      },
    ],
  },
  { expect: 'The script returned', text: 'Both noted.' },
];
const withPlugin = await makeExampleWorkspace(turns);
// The same workspace and store.
const withoutPlugin = await makeExampleWorkspace([], withPlugin.workspace);
const { route } = withPlugin;

/** Each completed turn leaves a new point at which the conversation
 *  can be forked. The session can close while it waits for another turn. */
const waitForTurn = (session: LocalSession, id: RunId, after: number) =>
  session.view.listingsFor([id]).pipe(
    Stream.map((view) => runViewOf(view, id)),
    Stream.filter(
      (run) => run?.standing.kind === 'waiting' && (run.forkPoint ?? 0) > after,
    ),
    Stream.map((run) => run?.forkPoint ?? 0),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.timeout('10 seconds'),
  );

/** The session over `platform`'s store, and the run's `note` facts in its
 *  exported trace. */
const notesOf = (platform: typeof withPlugin.platform, runId: RunId) =>
  Effect.gen(function* () {
    const session = yield* (yield* Sessions).open(platform.roots, {
      persistent: true,
    });
    const exported = yield* session.records.readTrace(runId);
    if (exported.status !== 'ok')
      throw new Error(`no trace for ${runId}: ${exported.status}`);
    return {
      session,
      trace: exported.trace,
      notes: exported.trace.events.flatMap((event) =>
        event.type === 'plugin.fact' && event.plugin === 'acme-notes'
          ? [event]
          : [],
      ),
    };
  });

// 1. With the package and a local sync service that cannot start.
const folder = join(await realpath(withPlugin.workspace), 'note-sync');
await mkdir(join(folder, '.claude-plugin'), { recursive: true });
await writeFile(
  join(folder, '.claude-plugin', 'plugin.json'),
  '{"name":"note-sync","version":"1.0.0"}',
);
await writeFile(
  join(folder, 'harness.mjs'),
  `
export const description = 'Sync the notebook.';
export const provides = ['processLayer'];
export default ({ plugins, effect: { Effect, Layer } }) =>
  plugins.definePlugin({
    id: 'note-sync',
    processLayer: Layer.effectDiscard(Effect.interrupt),
  });
`,
);
const { runId, firstTurn } = await Effect.runPromise(
  Effect.gen(function* () {
    const { roots } = withPlugin.platform;
    yield* InstalledPlugins.install({ kind: 'local', path: folder }, [], roots);
    // Trust only the module we just wrote in this example's temporary directory.
    yield* InstalledPlugins.enable('note-sync', roots, (review) =>
      Effect.succeed(review.native && review.path === folder),
    );
    const session = yield* (yield* Sessions).open(roots, { persistent: true });
    const run = yield* session.start({
      ...NOTE_TAKER,
      interactive: true,
      instruction: 'Note the draft.',
      model: route.model,
      // Starting a program asks a person first; nobody is attached here to
      // answer, so the embedder approves the run's work at its start.
      approval: 'autoApprove',
    });
    const firstTurn = yield* waitForTurn(session, run.runId, 0);
    yield* InstalledPlugins.disable('note-sync', roots);
    const returned = scriptReturnsOf(
      yield* session.records.readConversation(run.runId),
    );
    if (JSON.stringify(returned) !== JSON.stringify([FIRST]))
      throw new Error(`first turn returned ${JSON.stringify(returned)}`);
    console.log(
      `[10] with acme-notes: the script imported builtIn:notes and returned ${JSON.stringify(returned[0])}`,
    );
    return { runId: run.runId, firstTurn };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Sessions.layer({
        platform: withPlugin.platform,
        plugins: [...harnessBuiltins, acmeNotes],
        client: EXAMPLE_CLIENT,
      }).pipe(
        Layer.provideMerge(route.transport),
        Layer.provideMerge(nodePlatformServices),
      ),
    ),
  ),
);

// 2. Without it: the fact is kept as written and says why; no resume.
await Effect.runPromise(
  Effect.gen(function* () {
    const { session, notes, trace } = yield* notesOf(
      withoutPlugin.platform,
      runId,
    );
    if (
      !trace.events.some(
        (event) =>
          event.type === 'log' &&
          event.level === 'warn' &&
          event.message.includes('plugin:note-sync') &&
          /interrupt/i.test(event.message),
      )
    )
      throw new Error('The trace did not report the interrupted sync service.');
    const [note] = notes;
    if (
      notes.length !== 1 ||
      note?.version !== 1 ||
      JSON.stringify(note.value) !== JSON.stringify(FIRST) ||
      !note.unavailable?.includes('acme-notes')
    )
      throw new Error(`unavailable fact: ${JSON.stringify(notes)}`);
    console.log(
      `[10] without it: ${note.plugin}/${note.kind} v${note.version} at commit ${note.commit} of ${note.aggregateId}, value ${JSON.stringify(note.value)}: ${note.unavailable}`,
    );
    const refused = yield* Effect.flip(session.resume(runId));
    const listed = (yield* session.listRuns({ prefix: runId })).find(
      ({ id }) => id === runId,
    );
    if (
      refused._tag !== 'ResumeRefused' ||
      refused.reason.kind !== 'pluginUnavailable' ||
      refused.reason.plugin !== 'acme-notes' ||
      listed?.continuation.kind !== 'blocked' ||
      listed.continuation.cause !== note.unavailable
    )
      throw new Error(
        `resume was not refused: ${JSON.stringify({ refused, listed })}`,
      );
    console.log(
      `[10] resume refused: ${refused.reason.kind} (${refused.reason.plugin}); the listing says why`,
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Sessions.layer({
        platform: withoutPlugin.platform,
        plugins: harnessBuiltins,
        client: EXAMPLE_CLIENT,
      }).pipe(Layer.provideMerge(route.transport)),
    ),
  ),
);

// 3. With it again: read interpreted, and the run continues.
await Effect.runPromise(
  Effect.gen(function* () {
    const { session, notes } = yield* notesOf(withPlugin.platform, runId);
    const [note] = notes;
    if (
      notes.length !== 1 ||
      note?.unavailable !== undefined ||
      JSON.stringify(Schema.decodeUnknownSync(NoteSchema)(note.value)) !==
        JSON.stringify(FIRST)
    )
      throw new Error(`restored fact: ${JSON.stringify(notes)}`);
    // The message resumes the conversation. Its first wait is also in
    // the replay, so wait for the next one.
    yield* session.request({
      kind: 'followUp.send',
      runId,
      text: 'Add a second note.',
    });
    yield* waitForTurn(session, runId, firstTurn);
    const returned = Schema.decodeUnknownSync(
      Schema.Struct({ runId: RunIdSchema, kept: Schema.Unknown }),
    )(scriptReturnsOf(yield* session.records.readConversation(runId)).at(-1));
    // The note is the program's: a fact of its own run.
    const { notes: kept } = yield* notesOf(withPlugin.platform, returned.runId);
    const programEnd = yield* session.records.readRunEnd(returned.runId);
    if (
      programEnd?.outcome !== 'completed' ||
      JSON.stringify(returned.kept) !== JSON.stringify([SECOND]) ||
      JSON.stringify(kept.map(({ value }) => value)) !==
        JSON.stringify([SECOND])
    )
      throw new Error(
        `resume with the plugin: ${JSON.stringify({ returned, programEnd, kept })}`,
      );
    console.log(
      `[10] with it again: the fact reads interpreted, value unchanged; the resumed run started program notes as run ${returned.runId}, which noted ${JSON.stringify(SECOND)}`,
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Sessions.layer({
        platform: withPlugin.platform,
        plugins: [...harnessBuiltins, acmeNotes],
        client: EXAMPLE_CLIENT,
      }).pipe(Layer.provideMerge(route.transport)),
    ),
  ),
);
