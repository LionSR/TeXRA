export const aliases: Readonly<Record<string, string>>;
export const viteResolve: () => {
  alias: { find: string | RegExp; replacement: string }[];
  dedupe: string[];
};
export const rootDir: string;
