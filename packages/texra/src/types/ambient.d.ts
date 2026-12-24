/**
 * Ambient module declarations the app and its hosts need: untyped
 * third-party packages the app imports, and the asset imports (CSS, LaTeX
 * templates, Monaco workers) the host bundlers load. The harness keeps only
 * what its own sources import, in `packages/harness/src/types/ambient.d.ts`.
 */

/**
 * Type declarations for CSS imports.
 *
 * Supports Vite's ?inline suffix for importing CSS as string.
 */

// CSS as string (Vite ?inline suffix)
declare module '*.css?inline' {
  const content: string;
  export default content;
}

// Standard CSS imports (Vite)
declare module '*.css' {
  const content: string;
  export default content;
}

declare module 'highlightjs-lean' {
  import { LanguageFn } from 'highlight.js';
  const lean: LanguageFn;
  export default lean;
}

declare module 'markdown-it-texmath' {
  import type { MarkdownIt } from 'markdown-it';

  interface TexmathOptions {
    engine: unknown;
    delimiters?: string | string[];
    katexOptions?: Record<string, unknown>;
  }

  interface TexmathRule {
    name: string;
    rex: RegExp;
    tmpl: string;
    tag: string;
    displayMode?: boolean;
  }

  interface TexmathRules {
    brackets: {
      inline: TexmathRule[];
      block: TexmathRule[];
    };
    dollars: {
      inline: TexmathRule[];
      block: TexmathRule[];
    };
    beg_end: {
      block: TexmathRule[];
    };
  }

  /** A markdown-it plugin (`md.use(texmath, options)`) with its rule tables. */
  interface Texmath {
    (md: MarkdownIt, options?: TexmathOptions): void;
    block: (rule: TexmathRule) => MarkdownItBlockRule;
    rules: TexmathRules;
  }

  type MarkdownItBlockRule = (
    state: unknown,
    startLine: number,
    endLine: number,
    silent: boolean,
  ) => boolean;

  const texmath: Texmath;
  export = texmath;
}
