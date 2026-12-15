/** Run one of this package's build scripts with `env` over this process's
 *  environment; throws when it fails. */
export function runCliBuild(
  script: string,
  env?: Readonly<Record<string, string>>,
): void;
