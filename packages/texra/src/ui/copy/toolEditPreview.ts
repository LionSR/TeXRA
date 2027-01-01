/** The control that opens a finished edit's diff. */
export const OPEN_DIFF = 'Open diff';

/** A finished edit's diff, as every host titles it. */
export const finishedEditTitle = (relativePath: string): string =>
  `Edit of ${relativePath}`;
