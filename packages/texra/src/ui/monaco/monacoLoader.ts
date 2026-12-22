// Shared Monaco loader for every webview/renderer host.
//
// Extracted from progressView's TexraDiffView, which owned the only copy. The
// desktop editor pane needs the identical setup, and Monaco's worker
// configuration is a module-global (`self.MonacoEnvironment`) — two independent
// copies would race to install it and whichever lost would silently hand the
// wrong worker to a language service. One loader, one `MonacoEnvironment`
// assignment, shared promise cache.
//
// Everything in here reaches `monaco-editor`. The path -> language-id table
// lives in `@ui/highlighting/languageForPath` precisely so callers that only
// need a language id do not import this module — see the comment there for
// what that costs.

import type { Theme } from '@texra/shared/ipc';
import { themeIsDark } from '@ui/wa/waColorScheme';

export type MonacoModule = typeof import('monaco-editor/editor/editor.api.js');

interface MonacoWorkerConstructors {
  editor: new () => Worker;
  json: new () => Worker;
  css: new () => Worker;
  html: new () => Worker;
  ts: new () => Worker;
}

let monacoLoad: Promise<MonacoModule> | undefined;
let workersConfigured = false;

function setupMonacoWorkers(workers: MonacoWorkerConstructors): void {
  if (workersConfigured) return;
  self.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      switch (label) {
        case 'json':
          return new workers.json();
        case 'css':
        case 'scss':
        case 'less':
          return new workers.css();
        case 'html':
        case 'handlebars':
        case 'razor':
          return new workers.html();
        case 'typescript':
        case 'javascript':
          return new workers.ts();
        default:
          return new workers.editor();
      }
    },
  };
  workersConfigured = true;
}

/**
 * Loads Monaco, registers its languages, and installs its workers once per host.
 *
 * The promise is cached so concurrent callers share one download; a failure
 * clears the cache so a later attempt can retry rather than being stuck with a
 * rejected promise forever.
 *
 * The bare API needs both editor features and language registrations. Register
 * features before creating any editor or model: Monaco snapshots singleton
 * services at first use, so late registration leaves suggestions, code actions
 * and other contributions without their dependencies.
 *
 * Grammars and language services remain lazy; these registration modules load
 * their implementation only when a file of that language is opened.
 */
export async function loadMonaco(): Promise<MonacoModule> {
  monacoLoad ??= (async () => {
    try {
      const [
        monaco,
        ,
        ,
        ,
        editorWorker,
        jsonWorker,
        cssWorker,
        htmlWorker,
        tsWorker,
      ] = await Promise.all([
        import('monaco-editor/editor/editor.api.js'),
        import('monaco-editor/features/register.all.js'),
        import('monaco-editor/languages/register.all.js'),
        import('monaco-editor/languages/features/register.all.js'),
        import('monaco-editor/editor/editor.worker?worker'),
        import('monaco-editor/language/json/json.worker?worker'),
        import('monaco-editor/language/css/css.worker?worker'),
        import('monaco-editor/language/html/html.worker?worker'),
        import('monaco-editor/language/typescript/ts.worker?worker'),
      ]);
      setupMonacoWorkers({
        editor: editorWorker.default,
        json: jsonWorker.default,
        css: cssWorker.default,
        html: htmlWorker.default,
        ts: tsWorker.default,
      });
      registerTexLanguages(monaco);
      return monaco;
    } catch (error) {
      monacoLoad = undefined;
      throw error;
    }
  })();
  return monacoLoad;
}

let texLanguagesRegistered = false;

/**
 * Registers `latex` and `bibtex` grammars.
 *
 * Monaco bundles no TeX support — the closest it ships is `restructuredtext` —
 * yet .tex is the single most common file type in this app, so the one language
 * users most need highlighted is the one Monaco cannot provide. These Monarch
 * definitions are small on purpose: commands, math, comments, and the
 * environment name inside \begin/\end, which is what makes a source file
 * scannable. Full TeX tokenization is not the goal.
 */
function registerTexLanguages(monaco: MonacoModule): void {
  if (texLanguagesRegistered) return;
  texLanguagesRegistered = true;

  monaco.languages.register({
    id: 'latex',
    aliases: ['LaTeX', 'latex', 'TeX'],
  });
  monaco.languages.setMonarchTokensProvider('latex', {
    // `defaultToken: ''` leaves prose unstyled, so highlighting marks up the
    // markup rather than recoloring the author's text.
    defaultToken: '',
    tokenizer: {
      root: [
        // A `%` inside a URL argument is part of the URL.
        [
          /(\\(?:url|nolinkurl|path|href))(\s*)(\{)([^{}]*)(\})/,
          ['keyword', '', 'delimiter.curly', 'string', 'delimiter.curly'],
        ],
        [/%.*$/, 'comment'],
        // \begin{...} / \end{...}: the environment name carries more meaning
        // than the command itself, so it gets its own token.
        [
          /(\\(?:begin|end))(\s*)(\{)([^}]*)(\})/,
          ['keyword', '', 'delimiter.curly', 'type', 'delimiter.curly'],
        ],
        [/\\[a-zA-Z@]+\*?/, 'keyword'],
        // Escaped literals, before the math rules below claim the $.
        [/\\[^a-zA-Z@]/, 'string.escape'],
        [/\$\$/, { token: 'string', next: '@displayMath' }],
        [/\$/, { token: 'string', next: '@inlineMath' }],
        [/[{}]/, 'delimiter.curly'],
        [/[[\]]/, 'delimiter.square'],
        [/[&~^_]/, 'operator'],
      ],
      // Math runs are tokenized as one span: inside math, TeX's own syntax
      // matters less to a reader than seeing where the math starts and stops.
      inlineMath: [
        [/[^\\$]+/, 'string'],
        [/\\[a-zA-Z@]+/, 'keyword'],
        [/\\./, 'string.escape'],
        [/\$/, { token: 'string', next: '@pop' }],
      ],
      displayMath: [
        [/[^\\$]+/, 'string'],
        [/\\[a-zA-Z@]+/, 'keyword'],
        [/\\./, 'string.escape'],
        [/\$\$/, { token: 'string', next: '@pop' }],
        [/\$/, 'string'],
      ],
    },
  });
  monaco.languages.setLanguageConfiguration('latex', {
    comments: { lineComment: '%' },
    brackets: [
      ['{', '}'],
      ['[', ']'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '$', close: '$' },
    ],
  });

  monaco.languages.register({
    id: 'bibtex',
    aliases: ['BibTeX', 'bibtex'],
  });
  monaco.languages.setMonarchTokensProvider('bibtex', {
    defaultToken: '',
    tokenizer: {
      root: [
        [/%.*$/, 'comment'],
        // @article{key, ... — the entry type and citation key are what you scan
        // a .bib file for.
        [/(@[a-zA-Z]+)(\s*)([{(])/, ['keyword', '', 'delimiter.curly']],
        [/[a-zA-Z][\w-]*(?=\s*=)/, 'attribute.name'],
        // A field's value is text, where a `%` is a character of a URL.
        [
          /(=)(\s*)(\{)/,
          ['operator', '', { token: 'delimiter.curly', next: '@braced' }],
        ],
        [/(=)(\s*)(")/, ['operator', '', { token: 'string', next: '@quoted' }]],
        [/"([^"\\]|\\.)*"/, 'string'],
        [/[{}()]/, 'delimiter.curly'],
        [/=/, 'operator'],
      ],
      braced: [
        [/[^\\{}]+/, ''],
        [/\\./, ''],
        [/\{/, { token: 'delimiter.curly', next: '@push' }],
        [/\}/, { token: 'delimiter.curly', next: '@pop' }],
      ],
      quoted: [
        [/[^\\{}"]+/, 'string'],
        [/\\./, 'string'],
        [/\{/, { token: 'delimiter.curly', next: '@braced' }],
        [/"/, { token: 'string', next: '@pop' }],
      ],
    },
  });
  monaco.languages.setLanguageConfiguration('bibtex', {
    comments: { lineComment: '%' },
    brackets: [
      ['{', '}'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '"', close: '"' },
    ],
  });
}

export function monacoThemeForHostTheme(
  theme: Theme,
): 'vs' | 'vs-dark' | 'hc-black' | 'hc-light' {
  const dark = themeIsDark(theme);
  if (theme === 'high-contrast' || theme === 'high-contrast-light')
    return dark ? 'hc-black' : 'hc-light';
  return dark ? 'vs-dark' : 'vs';
}
