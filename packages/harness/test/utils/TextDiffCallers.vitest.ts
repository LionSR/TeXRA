// Node imports
import { readFile, rm, symlink, writeFile } from 'node:fs/promises';

// Third-party imports
import { layer } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';
import { expect } from 'vitest';

// Local imports
import { approvedWriteConflict } from '@texra-ai/worldline/plugins';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { writeApprovedContent } from '@builtins/approval/approvedWrite';
import { resolveToolPath } from '@tools/pathResolution';

/** A host for the test's scope whose workspace holds `files`, and a tool
 *  call's services over it. */
const fakeHostWith = (files: Record<string, string> = {}) =>
  Effect.map(Layer.build(FakeHost.layer({ files })), (context) => {
    const host = Context.get(context, FakeHost);
    return {
      host,
      tools: Layer.provide(
        nativeToolTestLayer({ workingDirectory: host.path('workspace') }),
        Layer.succeedContext(context),
      ),
    };
  });

/** `paper.tex` as an edit tool resolves it when it proposes the edit. */
const paper = (host: FakeHost['Service']) => {
  const workspace = host.path('workspace');
  return resolveToolPath({ roots: { workspace }, cwd: workspace }, 'paper.tex');
};

layer(SessionGraph.hosted)('approved write', (it) => {
  it.effect(
    'applies an approved edit over unrelated concurrent changes and refuses conflicting ones',
    () =>
      Effect.gen(function* () {
        const original = 'alpha\nbeta\nomega\n';
        const final = 'alpha\nBETA\nomega\n';

        const first = yield* fakeHostWith({
          '/workspace/paper.tex': 'alpha\nbeta\nomega\nlocal\n',
        });
        const writeResult = yield* writeApprovedContent(
          yield* paper(first.host),
          original,
          final,
        ).pipe(Effect.provide(first.tools));

        expect(writeResult).toBe('alpha\nBETA\nomega\nlocal\n');
        expect(
          yield* Effect.tryPromise(() =>
            readFile(first.host.path('workspace/paper.tex'), 'utf-8'),
          ),
        ).toBe('alpha\nBETA\nomega\nlocal\n');

        // A concurrent change to the approved hunk is a conflict, never an
        // overwrite of that change with the approved content.
        const second = yield* fakeHostWith({
          '/workspace/paper.tex': 'rewritten\nby another\nwriter\n',
        });
        const conflict = yield* approvedWriteConflict(
          yield* paper(second.host),
          original,
          final,
        ).pipe(Effect.provide(second.tools));
        expect(conflict?.message).toContain('changed on disk');
        expect(
          yield* Effect.tryPromise(() =>
            readFile(second.host.path('workspace/paper.tex'), 'utf-8'),
          ),
        ).toBe('rewritten\nby another\nwriter\n');

        // Nor does it follow a link put in the file's place meanwhile.
        const third = yield* fakeHostWith({
          '/workspace/paper.tex': original,
          '/outside.tex': original,
        });
        const target = yield* paper(third.host);
        yield* Effect.promise(async () => {
          await rm(target.absolute);
          await symlink(third.host.path('outside.tex'), target.absolute);
        });
        const redirected = yield* approvedWriteConflict(
          target,
          original,
          final,
        ).pipe(Effect.provide(third.tools));
        expect(redirected?.message).toContain('changed on disk');
        expect(
          yield* Effect.tryPromise(() =>
            readFile(third.host.path('outside.tex'), 'utf-8'),
          ),
        ).toBe(original);
      }),
  );

  it.effect.each([
    {
      name: "a CRLF file's endings",
      before: 'alpha\r\nbeta\r\n',
      after: 'alpha\r\nBETA\r\n',
    },
    {
      name: 'the LF of a mostly-LF file with one CRLF line',
      before: 'alpha\r\nbeta\ngamma\n',
      after: 'alpha\nBETA\ngamma\n',
    },
  ])('keeps $name', ({ before, after }) =>
    Effect.gen(function* () {
      const { host, tools } = yield* fakeHostWith({
        '/workspace/paper.tex': before,
      });
      yield* writeApprovedContent(
        yield* paper(host),
        before.replaceAll('\r\n', '\n'),
        after.replaceAll('\r\n', '\n'),
      ).pipe(Effect.provide(tools));
      expect(
        yield* Effect.tryPromise(() =>
          readFile(host.path('workspace/paper.tex'), 'utf-8'),
        ),
      ).toBe(after);
    }),
  );

  it.effect('refuses a file that is not UTF-8 and leaves its bytes alone', () =>
    Effect.gen(function* () {
      const { host, tools } = yield* fakeHostWith({
        '/workspace/paper.tex': '',
      });
      const file = host.path('workspace/paper.tex');
      const latin1 = Buffer.from('caf\u00e9\nold\n', 'latin1');
      yield* Effect.promise(() => writeFile(file, latin1));
      const error = yield* writeApprovedContent(
        yield* paper(host),
        latin1.toString('utf-8'),
        'caf\ufffd\nnew\n',
      ).pipe(Effect.flip, Effect.provide(tools));

      expect(error.message).toMatch(/paper\.tex.*not valid UTF-8/);
      expect(yield* Effect.promise(() => readFile(file))).toStrictEqual(latin1);
    }),
  );
});
