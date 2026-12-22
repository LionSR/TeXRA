/**
 * What a host says when the service that shares a project's tasks between
 * processes is out of reach, so they run in this one: `here` names the
 * surface the person is looking at, `reason` is why the service was not
 * reached.
 */
export function runsHereOnlyMessage(
  here: 'window' | 'terminal',
  reason: string,
): string {
  return `TeXRA runs this project's tasks in this ${here} only, so other windows and terminals will not see them: ${reason}`;
}
