export const esmCjsGlobalsBanner = [
  'import { createRequire as __texraCreateRequire } from "node:module";',
  'const require = __texraCreateRequire(import.meta.url);',
  'const __filename = import.meta.filename;',
  'const __dirname = import.meta.dirname;',
].join('\n');
