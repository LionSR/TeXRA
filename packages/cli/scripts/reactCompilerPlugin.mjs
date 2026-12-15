// React Compiler handles the chat and the shared Ink kit. Leave TSX intact
// for esbuild. Compiling JSX here too would let the build shell's Babel
// environment choose a JSX runtime independently of the bundled React.
import { readFile } from 'node:fs/promises';

export function reactCompilerPlugin() {
  return {
    name: 'react-compiler',
    setup(build) {
      const filter = /[\\/]src[\\/](chat[\\/])?tui[\\/].*\.tsx$/;
      build.onLoad({ filter }, async ({ path }) => {
        const { transformAsync } = await import('@babel/core');
        const result = await transformAsync(await readFile(path, 'utf8'), {
          cwd: import.meta.dirname,
          filename: path,
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ['typescript', 'jsx'] },
          plugins: [
            [
              'babel-plugin-react-compiler',
              {
                target: '19',
                // A CLI bundle never hot-reloads, even in a development shell.
                environment: { enableResetCacheOnSourceFileChanges: false },
              },
            ],
          ],
        });
        if (!result?.code) {
          throw new Error(`react-compiler plugin: empty output for ${path}`);
        }
        return { contents: result.code, loader: 'tsx' };
      });
    },
  };
}
