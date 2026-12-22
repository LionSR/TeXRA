// Node imports
import { readFile, writeFile } from 'node:fs/promises';

// Third-party imports
import { layer } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';
import { expect } from 'vitest';

// Local imports
import { approvedWriteConflict } from '@texra-ai/worldline/plugins';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { writeApprovedContent } from '@tools/approval/approvedWrite';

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
          'paper.tex',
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
          'paper.tex',
          original,
          final,
        ).pipe(Effect.provide(second.tools));
        expect(conflict?.message).toContain('changed on disk');
        expect(
          yield* Effect.tryPromise(() =>
            readFile(second.host.path('workspace/paper.tex'), 'utf-8'),
          ),
        ).toBe('rewritten\nby another\nwriter\n');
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
        'paper.tex',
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
        'paper.tex',
        latin1.toString('utf-8'),
        'caf\ufffd\nnew\n',
      ).pipe(Effect.flip, Effect.provide(tools));

      expect(error.message).toMatch(/paper\.tex.*not valid UTF-8/);
      expect(yield* Effect.promise(() => readFile(file))).toStrictEqual(latin1);
    }),
  );
});
