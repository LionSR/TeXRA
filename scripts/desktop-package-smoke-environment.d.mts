export interface DesktopSmokePaths {
  profile: string;
}

export function buildDesktopSmokeEnvironment(
  sourceEnvironment: NodeJS.ProcessEnv,
  paths: DesktopSmokePaths,
): NodeJS.ProcessEnv;

export function rememberOpenProject(
  dataRoot: string,
  workspaceRoot: string,
): Promise<void>;
