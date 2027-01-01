import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { text } from 'node:stream/consumers';

import { it } from '@effect/vitest';
import {
  Deferred,
  Schedule,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Scope,
  ScopedRef,
  Context,
  Schema,
} from 'effect';
import { assert, describe, expect, vi } from 'vitest';

import { processRunning } from '@texra-ai/worldline/node';
import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { ProjectTools, stepFor } from '@agent/runtime/loop/step';
import { guardedToolCall, readCallInput } from '@agent/runtime/loop/toolGuard';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionRoots } from '@platform/workspaceRoots';
import { freshRunState } from '@shared/session/runState';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { captureLogEntries } from '@test/support/logSinkCapture';
import { nativeToolTestLayer, noStep } from '@test/support/nativeToolTestLayer';
import { noopTrace } from '@test/support/noopTrace';
import { testBinding } from '@test/support/modelConfigTestUtils';
import {
  scriptedModel,
  testAgentRun,
  textTurn,
} from '@test/support/scriptedRunLayers';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';
import { declarationOf } from '@tools/core/declarations';
import { ToolCatalogOwner, toolCatalogLayer } from '@tools/liveTools';
import { mcpPluginLoader } from '@tools/mcp/mcpConfig';
import { toolTable } from '@tools/toolTable';
import {
  autoDecideRequests,
  createRecordingHost,
  decideRequest,
} from '@test/agent/progressTestUtils';

/** The per-install key env values are digested under, fixed. */
const TEST_REVISION_KEY = Effect.succeed('00'.repeat(32));

/** A stdio MCP server listing one tool, `echo`, that answers one call; its
 *  input requires one of its fields, and has an array property named
 *  `default` that names no `items`. With
 *  `FIXTURE_MODE=hang` it never answers a call: it records the call's id
 *  beside its pid file, and the last cancellation it receives. With
 *  `FIXTURE_MODE=old` it knows only the methods of MCP 2025-11-25. With
 *  `FIXTURE_MODE=crash` a child of it writes the last of its stderr once it
 *  is gone (detached, or Windows would end it with its parent). */
const FIXTURE_SERVER = `
const fs = require('node:fs');
fs.writeFileSync(process.argv[2], String(process.pid));
if (process.env.FIXTURE_MODE === 'crash') {
  const last = require('node:child_process').spawn(process.execPath, ['-e',
    "process.stdin.on('end', () => console.error('fixture: out of memory')).resume()",
  ], { detached: true, stdio: ['pipe', 'ignore', 'inherit'] });
  last.unref();
  last.stdin.unref();
}
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
// Written whole, then renamed into place: a reader never sees it partial.
const record = (suffix, text) => {
  fs.writeFileSync(process.argv[2] + suffix + '.tmp', text);
  fs.renameSync(process.argv[2] + suffix + '.tmp', process.argv[2] + suffix);
};
require('node:readline')
  .createInterface({ input: process.stdin })
  .on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'server/discover' && process.env.FIXTURE_MODE !== 'old')
      send({ jsonrpc: '2.0', id, result: {
        resultType: 'complete', ttlMs: 0, cacheScope: 'private',
        supportedVersions: ['2026-07-28'],
        capabilities: { tools: {} },
      } });
    else if (method === 'tools/list')
      send({ jsonrpc: '2.0', id, result: { resultType: 'complete', ttlMs: 0, cacheScope: 'private', tools: [{
        name: 'echo',
        description: 'Echo the text.',
        inputSchema: { type: 'object', properties: { text: { type: 'string' }, default: { type: 'array' } }, anyOf: [{ required: ['text'] }, { required: ['default'] }] },
      }] } });
    else if (method === 'tools/call' && process.env.FIXTURE_MODE === 'hang')
      record('.called', String(id));
    else if (method === 'notifications/cancelled')
      record('.cancelled', JSON.stringify(params));
    else if (method === 'tools/call')
      send({ jsonrpc: '2.0', id, result: { resultType: 'complete', content: [{
        type: 'text',
        text: 'echo: ' + params.arguments.text + ' (key: ' + (process.env.FIXTURE_API_KEY ?? 'unset') + ')',
      }] } });
    else if (id !== undefined)
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: method } });
  });
`;

/** The tool table over the MCP config in `dir`, read through the node FileSystem. */
const mcpToolTableLayer = (dir: string) =>
  toolCatalogLayer(toolTable([]), path.join(dir, 'mcp.json'), {
    copies: path.join(dir, 'native'),
    harness: {},
  }).pipe(Layer.provide(nodePlatformLayer));

/** The tools a run declaring the fixture server is offered: its first step
 *  opened in `session` over a session catalog of the MCP tool table, held in
 *  the caller's scope as a run holds its step, with the warnings it raised. */
const openFixtureStep = (session: Context.Context<SessionServices>) =>
  Effect.gen(function* () {
    const tools = yield* (yield* ToolCatalogOwner).session;
    const declared = ['mcp__fixture__*'];
    const held = yield* tools.hold(declared, true);
    const warnings = [...held.warnings];
    const run = testAgentRun(
      {
        runId: Schema.decodeSync(RunIdSchema)(crypto.randomUUID()),
        env: { roots: Context.get(session, SessionRoots), cwd: undefined },
        logger: {
          ...noopTrace,
          warn: (message) => Effect.sync(() => warnings.push(message)),
        },
        model: yield* ScopedRef.make(() =>
          testBinding(scriptedModel([textTurn('')]).model),
        ),
        steps: yield* noStep(),
        scope: yield* Effect.scope,
      },
      {
        toolInputs: {
          tools: declared,
          runTools: [],
          injectTools: false,
          injectInstalled: false,
          held,
        },
      },
    );
    const step = yield* stepFor(run, freshRunState(0), false).pipe(
      Effect.provideService(ProjectTools, tools),
      Effect.provide(session),
    );
    return { tools: step.tools, warnings };
  });

/** A temporary directory, removed when the test's scope closes. */
const tempDir = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(path.join(os.tmpdir(), 'texra-mcp-'))),
  (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
);

/** The text of `file` once the fixture server has written it. */
const writtenText = (file: string) =>
  Effect.sync(() => existsSync(file)).pipe(
    Effect.repeat({
      schedule: Schedule.spaced('20 millis'),
      until: (done) => done,
    }),
    Effect.timeout('5 seconds'),
    Effect.map(() => readFileSync(file, 'utf8')),
  );

describe('MCP server plugins', () => {
  // Live clock: a real child process answers over stdio, and the approval
  // reaches the session view through the session's own fibers.
  it.layer(SessionGraph.hosted, { excludeTestServices: true })((it) => {
    it.effect(
      'offers a configured server tools, gates each call on approval, and stops the server with the composition',
      () =>
        Effect.gen(function* () {
          // The session the call's approval request opens on, with a recording
          // host attached; opened before the tool layer below, which serves
          // the process services of a call.
          const session = yield* isolatedTestSession(
            createRecordingHost().interactions,
          );
          yield* Effect.gen(function* () {
            const dir = yield* tempDir;
            const pidFile = path.join(dir, 'pid');
            writeFileSync(path.join(dir, 'server.cjs'), FIXTURE_SERVER);
            const writeConfig = (mode: string) =>
              writeFileSync(
                path.join(dir, 'mcp.json'),
                JSON.stringify({
                  mcpServers: {
                    fixture: {
                      command: process.execPath,
                      args: [path.join(dir, 'server.cjs'), pidFile],
                      env: { FIXTURE_MODE: mode },
                    },
                  },
                }),
              );
            writeConfig('a');
            // A credential-shaped variable of this process never reaches the
            // server unless its entry names it.
            vi.stubEnv('FIXTURE_API_KEY', 'secret');
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => vi.unstubAllEnvs()),
            );

            const services = yield* Layer.build(mcpToolTableLayer(dir));
            const open = (pin: Scope.Scope) =>
              openFixtureStep(session).pipe(
                Scope.provide(pin),
                Effect.provideContext(services),
              );
            const pin = yield* Scope.make();
            const resolved = yield* open(pin);
            expect(resolved.warnings).toEqual([]);
            // Providers reject a request whose tool has a root `anyOf`, and
            // an array property that names no `items`.
            expect(resolved.tools.sent).toEqual([
              expect.objectContaining({
                name: 'mcp__fixture__echo',
                parameters: {
                  type: 'object',
                  properties: {
                    text: { type: 'string' },
                    default: { type: 'array', items: {} },
                  },
                  description: 'Requires text, or default.',
                },
              }),
            ]);
            const pid = Number(readFileSync(pidFile, 'utf8'));
            expect(processRunning(pid)).toBe(true);

            // An edited env value is a new revision: a run opened now gets its
            // own server, whose tools supersede the old revision's in the catalog
            // while the open run keeps the server it started with.
            writeConfig('b');
            const editedPin = yield* Scope.make();
            yield* open(editedPin);
            const editedPid = Number(readFileSync(pidFile, 'utf8'));
            expect(editedPid).not.toBe(pid);
            yield* Scope.close(editedPin, Exit.void);

            // The call goes through the loop's guard: a request the
            // session's approval authority opens, answered here.
            const runId = Schema.decodeSync(RunIdSchema)('a99f0000c0d1');
            yield* publishTestRunStart(session, runId);
            const requestOpened = yield* Deferred.make<void>();
            const requests = yield* autoDecideRequests(session, () => {
              Deferred.doneUnsafe(requestOpened, Effect.void);
              return null;
            });
            const tool =
              resolved.tools.registry.get('mcp__fixture__echo')?.tool;
            assert.exists(tool);
            // A script's author reads the same fields.
            expect(declarationOf(tool.definition, false)).toContain(
              '{ text?: string; default?: unknown[] } & ({ text: string } | { default: unknown[] })',
            );
            const call = yield* Effect.forkChild(
              guardedToolCall(
                tool,
                readCallInput(tool.definition, { text: 'hi' }),
              ).pipe(
                Effect.provide(
                  nativeToolTestLayer({
                    run: { session, runId },
                  }),
                ),
              ),
            );
            yield* Deferred.await(requestOpened);
            const [opened] = requests.opened;
            assert.exists(opened);
            expect(opened.payload).toMatchObject({
              kind: 'toolCall',
              data: { tool: 'mcp__fixture__echo', input: { text: 'hi' } },
            });
            yield* decideRequest(
              session,
              { runId, requestId: opened.requestId },
              { action: 'approve' },
            );
            expect(yield* Fiber.join(call)).toMatchObject({
              status: 'executed',
              output: 'echo: hi (key: unset)',
            });

            // The run's pin was the server's last holder: closing it stops the
            // server.
            yield* Scope.close(pin, Exit.void);
            yield* Effect.sync(
              () => processRunning(pid) || processRunning(editedPid),
            ).pipe(
              Effect.repeat({
                schedule: Schedule.spaced('20 millis'),
                while: (alive) => alive,
              }),
              Effect.timeout('5 seconds'),
            );
            expect([processRunning(pid), processRunning(editedPid)]).toEqual([
              false,
              false,
            ]);
          }).pipe(Effect.scoped, Effect.provide(nativeToolTestLayer()));
        }),
      20_000,
    );

    // Failure mode: a call the run stops waiting for (a stop, or the call's
    // timeout) is never cancelled, so the server keeps working on it.
    it.effect(
      'tells the server when a call is abandoned',
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const pidFile = path.join(dir, 'pid');
          writeFileSync(path.join(dir, 'server.cjs'), FIXTURE_SERVER);
          writeFileSync(
            path.join(dir, 'mcp.json'),
            JSON.stringify({
              mcpServers: {
                fixture: {
                  command: process.execPath,
                  args: [path.join(dir, 'server.cjs'), pidFile],
                  env: { FIXTURE_MODE: 'hang' },
                },
              },
            }),
          );
          const session = yield* isolatedTestSession();
          const services = yield* Layer.build(mcpToolTableLayer(dir));
          const { tools } = yield* openFixtureStep(session).pipe(
            Effect.provideContext(services),
          );
          const tool = tools.registry.get('mcp__fixture__echo')?.tool;
          assert.exists(tool);

          const call = yield* Effect.forkChild(tool.call({ text: 'hi' }));
          const requestId = Number(yield* writtenText(`${pidFile}.called`));
          yield* Fiber.interrupt(call);

          expect(
            JSON.parse(yield* writtenText(`${pidFile}.cancelled`)),
          ).toMatchObject({ requestId });
        }).pipe(Effect.scoped, Effect.provide(nativeToolTestLayer())),
      20_000,
    );

    // Failure modes: a server that exits stays in the project's pool, so every
    // later run is offered tools whose calls can only fail; or it leaves the
    // pool before its stderr is read, and nothing says why it exited.
    it.effect(
      'starts a server again for the next run once its process has exited',
      () =>
        Effect.gen(function* () {
          const log = yield* captureLogEntries;
          const dir = yield* tempDir;
          const pidFile = path.join(dir, 'pid');
          writeFileSync(path.join(dir, 'server.cjs'), FIXTURE_SERVER);
          writeFileSync(
            path.join(dir, 'mcp.json'),
            JSON.stringify({
              mcpServers: {
                fixture: {
                  command: process.execPath,
                  args: [path.join(dir, 'server.cjs'), pidFile],
                  env: { FIXTURE_MODE: 'crash' },
                },
              },
            }),
          );
          const services = yield* Layer.build(mcpToolTableLayer(dir));
          // One session, as a chat's runs share it.
          const session = yield* Context.get(services, ToolCatalogOwner)
            .session;
          const open = Effect.map(
            session.hold(['mcp__fixture__*'], true),
            ({ loaded }) => ({
              pid: Number(readFileSync(pidFile, 'utf8')),
              offered: [...loaded.values()].flatMap(({ entries }) => [
                ...entries.keys(),
              ]),
            }),
          );
          const first = yield* Effect.scoped(open);
          process.kill(first.pid, 'SIGKILL');
          const next = yield* open.pipe(
            Effect.scoped,
            Effect.repeat({
              schedule: Schedule.spaced('20 millis'),
              while: ({ pid }) => pid === first.pid,
            }),
            Effect.timeout('5 seconds'),
          );
          expect(next.offered).toEqual(first.offered);
          expect(log.at('WARN').map(({ message }) => message)).toEqual([
            expect.stringContaining('fixture: out of memory'),
          ]);
        }).pipe(Effect.scoped, Effect.provide(nativeToolTestLayer())),
      20_000,
    );

    // Failure mode: a server on an older MCP revision starts with no tools
    // and nothing saying why.
    it.effect(
      'refuses a server on an older revision, saying so',
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          writeFileSync(path.join(dir, 'server.cjs'), FIXTURE_SERVER);
          writeFileSync(
            path.join(dir, 'mcp.json'),
            JSON.stringify({
              mcpServers: {
                fixture: {
                  command: process.execPath,
                  args: [path.join(dir, 'server.cjs'), path.join(dir, 'pid')],
                  env: { FIXTURE_MODE: 'old' },
                },
              },
            }),
          );
          const session = yield* isolatedTestSession();
          const services = yield* Layer.build(mcpToolTableLayer(dir));
          const { tools, warnings } = yield* openFixtureStep(session).pipe(
            Effect.provideContext(services),
          );
          expect(tools.sent).toEqual([]);
          expect(warnings.join('\n')).toContain(
            'it does not accept MCP 2026-07-28, which is required (server/discover (code -32601)); update the server',
          );
        }).pipe(Effect.scoped, Effect.provide(nativeToolTestLayer())),
      20_000,
    );
  });

  // Failure modes: an entry's credential header is not sent, or is carried to
  // the address a redirect names; an address's query reaches a transcript.
  it.layer(SessionGraph.hosted, { excludeTestServices: true })((it) => {
    it.effect(
      'offers the tools of a server at an address, and follows no redirect',
      () =>
        Effect.gen(function* () {
          const asked: string[] = [];
          const server = yield* Effect.acquireRelease(
            Effect.callback<Server>((resume) => {
              const started = createServer((request, response) => {
                asked.push(`${request.url} ${request.headers['x-key']}`);
                if (request.url?.startsWith('/moved')) {
                  response.writeHead(307, { location: '/elsewhere' }).end();
                  return;
                }
                void text(request).then((body) => {
                  const { id, method, params } = JSON.parse(body);
                  const result = {
                    'server/discover': {
                      supportedVersions: ['2026-07-28'],
                      capabilities: { tools: {} },
                    },
                    'tools/list': {
                      tools: [
                        { name: 'echo', inputSchema: { type: 'object' } },
                      ],
                    },
                    'tools/call': {
                      content: [
                        {
                          type: 'text',
                          text: `echo: ${params.arguments?.text}`,
                        },
                      ],
                    },
                  }[String(method)];
                  response
                    .writeHead(200, { 'content-type': 'application/json' })
                    .end(
                      JSON.stringify({
                        jsonrpc: '2.0',
                        id,
                        result: {
                          resultType: 'complete',
                          ttlMs: 0,
                          cacheScope: 'private',
                          ...result,
                        },
                      }),
                    );
                });
              }).listen(0, '127.0.0.1', () => resume(Effect.succeed(started)));
            }),
            (started) =>
              Effect.sync(() => {
                started.close();
                started.closeAllConnections();
              }),
          );
          const address = server.address();
          assert(typeof address === 'object' && address !== null);
          const origin = `http://127.0.0.1:${address.port}`;
          const dir = yield* tempDir;
          const services = yield* Layer.build(mcpToolTableLayer(dir));
          const open = (at: string) =>
            Effect.gen(function* () {
              writeFileSync(
                path.join(dir, 'mcp.json'),
                JSON.stringify({
                  mcpServers: {
                    fixture: {
                      type: 'http',
                      url: `${origin}${at}`,
                      headers: { 'X-Key': 'k1' },
                    },
                  },
                }),
              );
              return yield* openFixtureStep(yield* isolatedTestSession()).pipe(
                Effect.provideContext(services),
              );
            });

          const { tools, warnings } = yield* open('/mcp');
          expect(warnings).toEqual([]);
          const tool = tools.registry.get('mcp__fixture__echo')?.tool;
          assert.exists(tool);
          expect(tool.requiresApproval).toBe(true);
          expect(yield* tool.call({ text: 'hi' })).toMatchObject({
            status: 'executed',
            output: 'echo: hi',
          });

          const moved = yield* open('/moved?key=secret');
          expect(moved.tools.sent).toEqual([]);
          expect(moved.warnings.join('\n')).toContain('MCP HTTP status 307');
          expect(moved.warnings.join('\n')).not.toContain('secret');
          expect(asked).toEqual([
            '/mcp k1',
            '/mcp k1',
            '/mcp k1',
            '/moved?key=secret k1',
          ]);
        }).pipe(Effect.scoped, Effect.provide(nativeToolTestLayer())),
      20_000,
    );
  });

  it.live('reports an invalid config without quoting its text', () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const file = path.join(dir, 'mcp.json');
      // An unquoted value: V8's message for it quotes the surrounding text.
      writeFileSync(
        file,
        '{"mcpServers": {"s": {"command": "x", "env": {"K": sk-secret}}}}',
      );
      const fs = yield* FileSystem.FileSystem;
      const { plugins, warnings } = yield* mcpPluginLoader(
        fs,
        file,
        TEST_REVISION_KEY,
      )(['mcp__s__*']);
      expect(plugins).toEqual([]);
      expect(warnings).toEqual([`${file} is not valid JSON: Unexpected token`]);
    }).pipe(Effect.scoped, Effect.provide(nodePlatformLayer)),
  );
});
