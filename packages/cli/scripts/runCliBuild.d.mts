/** Run one of this package's build scripts with `args` and with `env` over
 *  this process's environment; throws when it fails. */
export function runCliBuild(
  script: string,
  env?: Readonly<Record<string, string>>,
  args?: readonly string[],
): void;
