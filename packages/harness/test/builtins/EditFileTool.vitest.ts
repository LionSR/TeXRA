// Test composition imports

// Node imports
import * as assert from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

// Third-party imports
import { layer } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';

// Local imports

import { undoHunks } from '@texra-ai/worldline/plugins';
import { seedEditedFiles } from '@test/support/runRecordSeeds';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import {
  FakeHost,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';
import { EditFileTool } from '@builtins/EditTool';

// Live clock: the session's publisher runs on real turns.
layer(SessionGraph.hosted, { excludeTestServices: true })('edit_file', (it) => {
  it.effect('edits the first line of a file that starts with a BOM', () =>
    Effect.gen(function* () {
      const host = Context.get(yield* Layer.build(FakeHost.layer()), FakeHost);
      const workspaceRoot = host.path('workspace');
      const session = yield* sessionHandleOf(
        yield* TestSession.open(host.roots),
      );
      const runId = yield* publishTestRunStart(session);
      const file = path.join(workspaceRoot, 'bom.tex');
      // The read and the write see the same bytes: a BOM one
      // of them dropped made line 1 differ, and the edit read as a
      // concurrent change to the line it replaces.
      mkdirSync(workspaceRoot, { recursive: true });
      writeFileSync(file, '\uFEFF\\section{Old}\nbody\n');
      yield* seedEditedFiles(session, runId, ['bom.tex']);

      // A literal edit also preserves every JavaScript replacement pattern.
      const replacement = "$& $' $` $$ $1 a$&b$$c \\sum_{i=1}^{n} $x_i$";
      const result = yield* EditFileTool.call({
        path: 'bom.tex',
        old_str: 'Old',
        new_str: replacement,
      }).pipe(
        Effect.provide(
          nativeToolTestLayer({
            callId: 'write',
            workingDirectory: workspaceRoot,
            run: { runId, session },
          }),
        ),
      );

      assert.strictEqual(result.status, 'executed');
      const written = readFileSync(file, 'utf-8');
      assert.strictEqual(written, `\uFEFF\\section{${replacement}}\nbody\n`);
      // The result records the change itself: taken back out of the
      // file as written, it gives the file a diff view shows beside it.
      assert.strictEqual(
        undoHunks(written, result.edits?.[0]?.hunks ?? []),
        '\uFEFF\\section{Old}\nbody\n',
      );
    }),
  );
});
