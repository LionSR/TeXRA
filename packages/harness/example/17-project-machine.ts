/**
 * Example 17 — projects on machines of their own (`OpenOptions.machine`).
 *
 * A project's files need not be on the machine Worldline runs on, nor its
 * commands run there. Give the open of its session a `FileSystem` and a
 * `ChildProcessSpawner`, the two services of Effect that reach them.
 *
 * 1. Opens two projects at once, each on its own machine. Their folders,
 *    `/projects/thesis` and `/projects/paper`, do not exist here.
 * 2. In each, an agent follows the project's `AGENTS.md`, writes a file, runs
 *    a command on it with a variable from the project's `.env`, and reads what
 *    the command wrote.
 * 3. Checks that each machine holds its own files, and that the run history
 *    stayed here.
 *
 * `folderMachine` stands in for a container. A real one asks the container for
 * each file, and starts each command in it: `docker exec`, or its own API.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { Context, Effect, FileSystem, Layer } from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as Spawner from 'effect/process/ChildProcessSpawner';
import { Sessions, type ProjectMachine } from '@texra-ai/worldline';
import { fileOps } from '@texra-ai/worldline/builtins';
import {
  nodePlatformServices,
  nodeWorkspaceRoots,
} from '@texra-ai/worldline/node';

import {
  EXAMPLE_CLIENT,
  makeExampleWorkspace,
  type ScriptedTurn,
} from './_support.ts';

const TWO_PATHS = new Set(['copy', 'copyFile', 'link', 'rename', 'symlink']);

/** A machine whose disk is the folder `disk`: `/a` there is `<disk>/a`. */
const folderMachine = (disk: string): ProjectMachine =>
  Layer.effectContext(
    Effect.gen(function* () {
      const here = (file: unknown) =>
        typeof file === 'string' ? join(disk, file) : file;
      const files = new Proxy(yield* FileSystem.FileSystem, {
        get(fs, name) {
          const operation: unknown = Reflect.get(fs, name);
          if (typeof operation !== 'function') return operation;
          return (file: unknown, second: unknown, ...rest: unknown[]) =>
            operation(
              here(file),
              TWO_PATHS.has(String(name)) ? here(second) : second,
              ...rest,
            );
        },
      });
      const { spawn } = yield* Spawner.ChildProcessSpawner;
      return Context.make(FileSystem.FileSystem, {
        ...FileSystem.make(files),
        realPath: (file) =>
          Effect.map(files.realPath(file), (real) =>
            join('/', relative(disk, real)),
          ),
      }).pipe(
        Context.add(
          Spawner.ChildProcessSpawner,
          Spawner.make((command) =>
            spawn(
              ChildProcess.isStandardCommand(command)
                ? ChildProcess.setCwd(
                    command,
                    join(disk, command.options.cwd ?? '/'),
                  )
                : command,
            ),
          ),
        ),
      );
    }),
  ).pipe(Layer.provide(nodePlatformServices));

const PROJECTS = ['thesis', 'paper'] as const;
const turnsOf = (project: string): ScriptedTurn[] => [
  {
    expect: `Write in the voice of the ${project}.`,
    toolCalls: [
      {
        name: 'write_file',
        input: {
          path: 'abstract.md',
          content: `The ${project} proves a bound.\n`,
        },
      },
    ],
  },
  {
    toolCalls: [
      {
        name: 'bash',
        input: {
          command: 'wc -w < abstract.md > "$WORDS_FILE"; cat abstract.md',
        },
      },
    ],
  },
  {
    expect: `The ${project} proves a bound.`,
    toolCalls: [
      { name: 'read_file', input: { path: `/projects/${project}/words.txt` } },
      { name: 'glob', input: { pattern: '*.md' } },
    ],
  },
  { expect: 'abstract.md', text: `The ${project} is ready.` },
];

const { workspace, platform, route } = await makeExampleWorkspace(
  PROJECTS.flatMap(turnsOf),
);

const work = Effect.fn(function* (project: (typeof PROJECTS)[number]) {
  const disk = join(workspace, 'machines', project);
  const folder = `/projects/${project}`;
  mkdirSync(join(disk, folder), { recursive: true });
  writeFileSync(
    join(disk, folder, 'AGENTS.md'),
    `Write in the voice of the ${project}.`,
  );
  writeFileSync(join(disk, folder, '.env'), 'WORDS_FILE=words.txt\n');
  const session = yield* (yield* Sessions).open(
    nodeWorkspaceRoots({
      workspaceRoot: folder,
      storageRoot: platform.roots.storageRoot,
      config: platform.roots.config,
    }),
    { persistent: true, machine: folderMachine(disk) },
  );
  return { project, session, folder, disk };
});

const program = Effect.gen(function* () {
  const open = yield* Effect.forEach(PROJECTS, work);
  for (const { project, session, folder, disk } of open) {
    const run = yield* session.start({
      system: 'You prepare the abstract.',
      tools: ['write_file', 'bash', 'read_file', 'glob'],
      instruction: 'Write the abstract and count its words.',
      model: route.model,
      approval: 'autoApprove',
    });
    const { outcome } = yield* run.result;
    const edited = yield* session.records.readWorkspaceFiles(run.runId);
    const words = readFileSync(join(disk, folder, 'words.txt'), 'utf8').trim();
    if (outcome !== 'completed' || words !== '5' || existsSync(folder))
      throw new Error(`${project}: ${outcome}, ${words} words`);
    if (edited.map((file) => file.path).join() !== 'abstract.md')
      throw new Error(`${project}: the file it wrote is not listed`);
    console.log(
      `[17] ${project}: written, counted and read on its own machine; history in ${relative(workspace, session.roots.storage).split('/')[0]}/ here`,
    );
  }
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: [fileOps],
      client: EXAMPLE_CLIENT,
    }).pipe(Layer.provideMerge(route.transport)),
  ),
);

await Effect.runPromise(program);
