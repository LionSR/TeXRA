/**
 * The oxlint configuration, loaded by `npm run lint` and the editor's oxlint
 * language server.
 *
 * Each import or property ban is a named set, listed once in a zone table with
 * the directories and files where it holds. oxlint keeps only the last
 * matching override's options for a rule, so `zoneOverrides` writes one
 * override per listed place carrying every set that holds there, the deepest
 * places last.
 */

// Third-party imports
import { defineConfig } from 'oxlint';
import type { DummyRule, OxlintOverride } from 'oxlint';

// Node imports
import { resolve, sep } from 'node:path';

// Local imports
import { aliases, rootDir } from './scripts/aliases.mjs';

interface ImportBan {
  group?: string[];
  regex?: string;
  allowTypeImports?: boolean;
  message: string;
}

interface PropertyBan {
  object?: string;
  property: string;
  message: string;
}

/** A ban set and where it holds: repository-relative directories or files. */
interface Zone<Ban> {
  bans: Ban[];
  in: string[];
  except?: string[];
}

/** The override globs for a directory or a file. */
const globs = (place: string) => [place, `${place}/**`];

/**
 * The import patterns for the tsconfig aliases that point under one of
 * `dirs`: each alias bare and with a subpath.
 */
function aliasPatterns(dirs: string[]): string[] {
  const roots = dirs.map((dir) => `${resolve(rootDir, dir)}${sep}`);
  return Object.entries(aliases)
    .filter(([, target]) =>
      roots.some((root) => `${target}${sep}`.startsWith(root)),
    )
    .flatMap(([alias]) => [alias, `${alias}/**`]);
}

/**
 * One override per place named in `zones`, ordered by depth so a deeper
 * place's override replaces the one around it. A place where no set holds
 * turns the rule off.
 */
function zoneOverrides<Ban>(
  rule: string,
  zones: Zone<Ban>[],
  options: (bans: Ban[]) => DummyRule,
): OxlintOverride[] {
  const covers = (places: string[] | undefined, path: string) =>
    places?.some((place) => path === place || path.startsWith(`${place}/`)) ??
    false;
  const places = [
    ...new Set(zones.flatMap((zone) => [...zone.in, ...(zone.except ?? [])])),
  ].toSorted((a, b) => a.split('/').length - b.split('/').length);
  return places.map((place) => {
    const bans = zones
      .filter((zone) => covers(zone.in, place) && !covers(zone.except, place))
      .flatMap((zone) => zone.bans);
    return {
      files: globs(place),
      rules: { [rule]: bans.length > 0 ? options(bans) : 'off' },
    };
  });
}

// Import bans

const VSCODE: ImportBan[] = [
  {
    group: ['vscode'],
    message: 'VS Code-free zone: reach the host through a port.',
  },
];

/** Everything under `dirs`, by alias or by a relative path into it. */
function importsOf(dirs: string[], message: string): ImportBan[] {
  const names = dirs.map((dir) => dir.split('/').at(-1)).join('|');
  const group = aliasPatterns(dirs);
  return [
    ...(group.length > 0 ? [{ group, message }] : []),
    { regex: `^(?:\\.\\./)+(?:packages/|src/)?(?:${names})/`, message },
  ];
}

const HOSTS = importsOf(
  ['packages/extension', 'packages/cli', 'packages/desktop', 'src/test-kernel'],
  'A host is reached through a port.',
);
const APP = importsOf(
  ['packages/texra'],
  "The harness takes the app's values as an input.",
);

const HARNESS_ENTRIES =
  'Outside the harness, import @texra-ai/worldline or its public subpaths (/builtins, /host, /node, /plugins, /schemas, /transcript), never a harness internal.';
/** The aliases into the harness's sources, and a path into them. */
const HARNESS_INTERNALS: ImportBan[] = [
  { group: aliasPatterns(['packages/harness']), message: HARNESS_ENTRIES },
  { regex: '(?:^|/)harness/src/', message: HARNESS_ENTRIES },
];

const BROWSER_BUNDLE: ImportBan[] = [
  {
    regex: '^@texra-ai/worldline(/builtins|/host|/node|/plugins)?$',
    message: 'Browser bundle: use @texra-ai/worldline/schemas or /transcript.',
  },
];

const VSCODE_OR_ELECTRON: ImportBan[] = [
  {
    group: ['vscode', 'vscode/**', 'electron', 'electron/**'],
    message: 'The CLI host must not import VS Code or Electron.',
  },
];

const LLM_ALONE =
  '@texra-ai/llm imports nothing else in the repo; take the value as an input.';
/**
 * Every tsconfig alias, the workspace's npm scope, and relative paths three
 * or more levels up.
 */
const REPO_MODULES: ImportBan[] = [
  { group: [...aliasPatterns(['.']), '@texra-ai/**'], message: LLM_ALONE },
  { regex: '^(?:\\.\\./){3,}', message: LLM_ALONE },
];

const VENDOR_SDKS: ImportBan[] = [
  {
    group: [
      '@anthropic-ai/sdk',
      '@anthropic-ai/sdk/**',
      '@google/genai',
      '@google/genai/**',
      'openai',
      'openai/**',
      'ws',
    ],
    message:
      'The browser-safe llm entry loads no vendor SDK: protocol code lives in api/.',
  },
];

// Property bans

const RUN_EFFECT: PropertyBan[] = [
  'runPromise',
  'runPromiseExit',
  'runSync',
  'runSyncExit',
  'runFork',
  'runCallback',
  'runMain',
].map((property) => ({
  property,
  message:
    'Run Effects only at a host entry or a runtime entry named in oxlint.config.mts.',
}));

const THEN: PropertyBan[] = [
  {
    property: 'then',
    message: '`.then(` chains in core: compose with Effect instead.',
  },
];

const PROCESS_INPUT: PropertyBan[] = ['argv', 'env', 'cwd'].map((property) => ({
  object: 'process',
  property,
  message: 'Read process input through runtime/platform/cliContext.ts.',
}));

const WRITE_THROUGH_SINKS =
  'Write output through runtime/platform/logSinks.ts.';
const OUTPUT: PropertyBan[] = [
  ...['log', 'error', 'warn'].map((property) => ({
    object: 'console',
    property,
    message: WRITE_THROUGH_SINKS,
  })),
  { object: 'process', property: 'exitCode', message: WRITE_THROUGH_SINKS },
];

/** Readers check these streams' TTY flags; writers write to them. */
const STREAMS: PropertyBan[] = ['stdout', 'stderr'].map((property) => ({
  object: 'process',
  property,
  message: WRITE_THROUGH_SINKS,
}));

// Zones

const VSCODE_FREE = [
  'packages/harness/src',
  'packages/texra/src',
  'packages/llm/src',
  'packages/desktop/src',
];

/**
 * The harness's source directories, lowest first: a directory imports only
 * from its own row and the rows before it.
 */
const HARNESS_LAYERS = [
  'types',
  'logger',
  'utils',
  'shared',
  'common',
  'platform',
  'skills',
  'model',
  'tools',
  'agent',
  'builtins',
  'controllers',
  'effect',
];

/** The app's source directories, lowest first, under the same rule. */
const APP_LAYERS = [
  'types',
  'shared',
  'common',
  'hosts',
  'utils',
  'platform',
  'telemetry',
  'model',
  'latex',
  'ui',
  'tools',
  'agent',
  'controllers',
];

const LAYER_ZONES: Zone<ImportBan>[] = [
  ...HARNESS_LAYERS.map((layer, rank) => ({
    in: [`packages/harness/src/${layer}`],
    bans: HARNESS_LAYERS.slice(rank + 1).flatMap((dir) =>
      importsOf(
        [`packages/harness/src/${dir}`],
        'The harness imports from a lower layer only (HARNESS_LAYERS in oxlint.config.mts).',
      ),
    ),
  })),
  ...APP_LAYERS.map((layer, rank) => {
    const message =
      'The app imports from a lower layer only (APP_LAYERS in oxlint.config.mts).';
    const above = APP_LAYERS.slice(rank + 1);
    return {
      in: [`packages/texra/src/${layer}`],
      bans: above.flatMap((dir) => [
        ...importsOf([`packages/texra/src/${dir}`], message),
        // One alias covers the whole package, so `importsOf` finds none here.
        { group: [`@texra/${dir}/**`], message },
      ]),
    };
  }),
];

/** Code bundled for a webview or a browser page. */
const BROWSER_BUNDLES = [
  'packages/texra/src/ui',
  'packages/desktop/src/renderer',
  'packages/trace-viewer/src',
];

/** Banned here: `.then(`, `new Promise` and an asserted object literal. */
const CORE = [
  'packages/harness/src/agent',
  'packages/harness/src/builtins',
  'packages/harness/src/shared/session',
  'packages/harness/src/shared/schemas',
  'packages/harness/src/tools',
  'packages/harness/src/controllers/session',
  'packages/harness/src/platform',
  'packages/harness/src/effect',
  'packages/llm/src',
  'packages/harness/src/index.ts',
  'packages/harness/src/builtins.ts',
  'packages/harness/src/bun.ts',
  'packages/harness/src/cloudflare.ts',
  'packages/harness/src/host.ts',
  'packages/harness/src/node.ts',
  'packages/harness/src/plugins.ts',
  'packages/harness/src/schemas.ts',
  'packages/harness/src/testing.ts',
  'packages/harness/src/transcriptEntry.ts',
];

/**
 * Code a script's realm evaluates, written as files and shipped as their
 * text: the realm's setup script and the plugins' script modules. It
 * runs in QuickJS, not in a host: a promise is the only way it waits, and
 * the only globals are the language's and the ones the bridge defines.
 */
const REALM = [
  'packages/harness/src/agent/codeSandbox/bridge.js',
  'packages/texra/src/tools/theory/programs',
  'packages/texra/src/tools/lean/programs',
];

/** Every package but the harness: sources, suites, scripts and tooling. */
const HARNESS_CONSUMERS = [
  'packages/cli',
  'packages/desktop',
  'packages/extension',
  'packages/llm',
  'packages/texra',
  'packages/trace-viewer',
];

/** The runtime entries outside the hosts: the files that may run an Effect. */
const RUNTIME_ENTRIES = [
  'packages/harness/src/platform/processRuntime.ts',
  'packages/harness/src/agent/codeSandbox/worker.ts',
  // Checks that a store answers in the call that asks it.
  'packages/harness/src/testing.ts',
  'packages/texra/src/ui/progress/sessionTransport.ts',
  'packages/texra/src/ui/settings/settingsHost.ts',
  'packages/trace-viewer/src/main.ts',
];

/** The llm protocol code, which may load Node built-ins and vendor SDKs. */
const LLM_PROTOCOLS = [
  'packages/llm/src/api',
  'packages/llm/src/oauth',
  'packages/llm/src/node.ts',
];

/** CLI files that read process input; the rest go through cliContext.ts. */
const CLI_READERS = ['packages/cli/src/runtime/platform/cliContext.ts'];

/** CLI files that write process output; the rest write through logSinks.ts. */
const CLI_WRITERS = [
  'packages/cli/src/runtime/platform/logSinks.ts',
  'packages/cli/src/config/runConfigTui.tsx',
  'packages/cli/src/chat/tui/runChatTui.tsx',
];

const IMPORT_ZONES: Zone<ImportBan>[] = [
  { bans: VSCODE, in: VSCODE_FREE },
  {
    bans: HOSTS,
    in: [
      'packages/harness/src',
      'packages/texra/src',
      'packages/trace-viewer/src',
    ],
  },
  { bans: APP, in: ['packages/harness/src'] },
  ...LAYER_ZONES,
  { bans: HARNESS_INTERNALS, in: HARNESS_CONSUMERS },
  { bans: BROWSER_BUNDLE, in: BROWSER_BUNDLES },
  {
    // The browser loads `shared/` too; a type leaves nothing in the bundle.
    bans: BROWSER_BUNDLE.map((ban) => ({ ...ban, allowTypeImports: true })),
    in: ['packages/texra/src/shared'],
  },
  { bans: VSCODE_OR_ELECTRON, in: ['packages/cli/src'] },
  { bans: REPO_MODULES, in: ['packages/llm/src'] },
  { bans: VENDOR_SDKS, in: ['packages/llm/src'], except: LLM_PROTOCOLS },
];

const PROPERTY_ZONES: Zone<PropertyBan>[] = [
  {
    bans: RUN_EFFECT,
    in: [
      'packages/harness/src',
      'packages/texra/src',
      'packages/llm/src',
      'packages/trace-viewer/src',
    ],
    except: RUNTIME_ENTRIES,
  },
  { bans: THEN, in: CORE, except: REALM },
  {
    bans: PROCESS_INPUT,
    in: ['packages/cli/src'],
    except: [
      ...CLI_READERS,
      // What the build stamped, not the user's environment.
      'packages/cli/src/bin/launch.ts',
      'packages/cli/src/runtime/platform/cliManifest.ts',
    ],
  },
  { bans: OUTPUT, in: ['packages/cli/src'], except: CLI_WRITERS },
  {
    bans: STREAMS,
    in: ['packages/cli/src'],
    except: [...CLI_READERS, ...CLI_WRITERS],
  },
];

export default defineConfig({
  plugins: ['typescript', 'unicorn', 'oxc', 'import', 'promise'],
  options: { reportUnusedDisableDirectives: 'error' },
  categories: {
    correctness: 'error',
  },
  rules: {
    'promise/valid-params': 'off',
    // It misses every use inside an Effect generator bound with
    // `{ self: this }`, so it reports members that are read there.
    'no-unused-private-class-members': 'off',
    'unicorn/no-useless-spread': 'off',
  },
  overrides: [
    {
      files: ['packages/*/src/**'],
      rules: { 'import/no-cycle': 'error' },
    },
    {
      files: ['**/*.{ts,tsx,mts,js,mjs,cjs}'],
      rules: {
        eqeqeq: ['error', 'always', { null: 'ignore' }],
        'no-throw-literal': 'error',
        'no-unused-vars': [
          'error',
          {
            args: 'after-used',
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
            caughtErrors: 'none',
            ignoreRestSiblings: true,
          },
        ],
        'typescript/no-explicit-any': 'error',
        // tsc checks a default import, and the default of a `?raw` import
        // is the file's text, whatever the file exports.
        'import/default': 'off',
      },
    },
    {
      // No type check reads a script, and many run only on the nightly or in
      // a release, where a name nothing defines would first fail.
      files: ['**/*.{mjs,cjs}'],
      env: { node: true },
      rules: {
        'no-undef': 'error',
      },
    },
    {
      // Scripts that also hand functions to a page to evaluate.
      files: ['packages/desktop/design-harness/shoot-site.mjs'],
      env: { browser: true },
    },
    {
      files: REALM.flatMap(globs),
      globals: {
        tools: 'readonly',
        subagent: 'readonly',
        self: 'readonly',
        program: 'readonly',
        searchTools: 'readonly',
        describeTool: 'readonly',
        section: 'readonly',
        console: 'readonly',
      },
      rules: {
        'no-undef': 'error',
      },
    },
    {
      files: [
        'src/test-kernel/**',
        'packages/*/test/**',
        'packages/*/tests/**',
      ],
      rules: {
        'typescript/no-non-null-assertion': 'error',
      },
    },
    {
      files: ['packages/*/src/**'],
      rules: {
        'typescript/no-non-null-assertion': 'error',
        'no-restricted-globals': [
          'error',
          {
            name: 'AbortController',
            message: 'Use fiber interruption or Effect.abortSignal.',
          },
        ],
      },
    },
    {
      files: CORE.flatMap(globs),
      rules: {
        'promise/avoid-new': 'error',
        'typescript/consistent-type-assertions': [
          'error',
          { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' },
        ],
      },
    },
    {
      files: ['packages/llm/src/**'],
      excludeFiles: LLM_PROTOCOLS.flatMap(globs),
      rules: {
        'import/no-nodejs-modules': 'error',
      },
    },
    ...zoneOverrides('no-restricted-imports', IMPORT_ZONES, (patterns) => [
      'error',
      { patterns },
    ]),
    ...zoneOverrides('no-restricted-properties', PROPERTY_ZONES, (bans) => [
      'error',
      ...bans,
    ]),
  ],
});
