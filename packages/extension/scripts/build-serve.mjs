// Bundle the headless TeXRA service (`texra service run` without the chat TUI)
// into `serve/texra-serve.mjs`, which the extension starts with VS Code's own
// runtime as Node (`ELECTRON_RUN_AS_NODE=1`). It sits one level below the
// extension root so it finds the extension's `resources/` and its
// `package.json` version, as the CLI's bundle finds its own.
import path from 'node:path';

import { runCliBuild } from '../../cli/scripts/runCliBuild.mjs';

runCliBuild(
  'build-bundle.mjs',
  {
    TEXRA_CLI_BUNDLE_OUTFILE: path.join(
      path.dirname(import.meta.dirname),
      'serve',
      'texra-serve.mjs',
    ),
  },
  ['--serve'],
);
