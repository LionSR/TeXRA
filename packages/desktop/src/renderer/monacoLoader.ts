// The one place that configures Monaco's workers (a module global) and its
// languages. Importing it reaches `monaco-editor`: a caller that only needs a
// language id takes it from `@ui/highlighting/languageForPath`.

export type MonacoModule = typeof import('monaco-editor/editor/editor.api.js');

let monacoLoad: Promise<MonacoModule> | undefined;

/**
 * Loads Monaco, its languages and its workers once; a failed load is tried
 * again by the next caller. The features register before any editor or model
 * exists: Monaco fixes its services at first use, and a late registration
 * leaves suggestions and code actions without theirs.
 */
export function loadMonaco(): Promise<MonacoModule> {
  monacoLoad ??= (async () => {
    try {
      const [monaco, , , , editor, json, css, html, ts] = await Promise.all([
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
      const workers: Record<string, { default: new () => Worker }> = {
        json,
        css,
        scss: css,
        less: css,
        html,
        handlebars: html,
        razor: html,
        typescript: ts,
        javascript: ts,
      };
      self.MonacoEnvironment = {
        getWorker: (_workerId, label) =>
          new (workers[label] ?? editor).default(),
      };
      registerTexLanguages(monaco);
      return monaco;
    } catch (error) {
      monacoLoad = undefined;
      throw error;
    }
  })();
  return monacoLoad;
}

/** Registers small `latex` and `bibtex` grammars, which Monaco does not have:
 *  commands, math, comments and environment names. */
function registerTexLanguages(monaco: MonacoModule): void {
  monaco.languages.register({
    id: 'latex',
    aliases: ['LaTeX', 'latex', 'TeX'],
  });
  monaco.languages.setMonarchTokensProvider('latex', {
    defaultToken: '',
    tokenizer: {
      root: [
        // A `%` inside a URL argument is part of the URL.
        [
          /(\\(?:url|nolinkurl|path|href))(\s*)(\{)([^{}]*)(\})/,
          ['keyword', '', 'delimiter.curly', 'string', 'delimiter.curly'],
        ],
        [/%.*$/, 'comment'],
        [
          /(\\(?:begin|end))(\s*)(\{)([^}]*)(\})/,
          ['keyword', '', 'delimiter.curly', 'type', 'delimiter.curly'],
        ],
        [/\\[a-zA-Z@]+\*?/, 'keyword'],
        // Before the math rules below claim the $.
        [/\\[^a-zA-Z@]/, 'string.escape'],
        [/\$\$/, { token: 'string', next: '@displayMath' }],
        [/\$/, { token: 'string', next: '@inlineMath' }],
        [/[{}]/, 'delimiter.curly'],
        [/[[\]]/, 'delimiter.square'],
        [/[&~^_]/, 'operator'],
      ],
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
