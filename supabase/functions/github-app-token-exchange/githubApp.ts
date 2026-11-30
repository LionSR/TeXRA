import { createAppAuth } from '@octokit/auth-app';
import { request } from '@octokit/request';
import { RequestError } from '@octokit/request-error';

/** GitHub's REST API with this function's headers; a failed request throws
 *  a `RequestError` carrying the response status. */
const github = request.defaults({
  headers: {
    'user-agent': 'texra-github-app-token-exchange',
    'x-github-api-version': '2022-11-28',
  },
});

/** Ids as GitHub's schema types them; the claims they are compared with are
 *  their decimal text. */
export interface GitHubRepositoryIdentity {
  id: number | bigint;
  ownerId: number | bigint;
  defaultBranch: string;
}

export interface GitHubAppClient {
  getRepositoryIdentity(): Promise<GitHubRepositoryIdentity>;
  isWorkflowOnDefaultBranch(
    path: string,
    workflowSha: string,
  ): Promise<boolean>;
  mintRepositoryToken(): Promise<string>;
}

/**
 * Bind GitHub App authentication to one repository named by the verified OIDC
 * claim. The first installation token is retained server-side and used only to
 * verify immutable repository identity and the default branch.
 */
export async function createGitHubAppClient(input: {
  appId: string;
  privateKey: string;
  owner: string;
  repo: string;
}): Promise<GitHubAppClient> {
  const auth = createAppAuth({
    appId: input.appId,
    privateKey: input.privateKey.replaceAll('\\n', '\n'),
  });
  const repo = { owner: input.owner, repo: input.repo };
  const withToken = ({ token }: { token: string }) =>
    github.defaults({ headers: { authorization: `Bearer ${token}` } });

  const { data: installation } = await withToken(await auth({ type: 'app' }))(
    'GET /repos/{owner}/{repo}/installation',
    repo,
  );
  const asInstallation = withToken(
    await auth({ type: 'installation', installationId: installation.id }),
  );
  const { data: repository } = await asInstallation(
    'GET /repos/{owner}/{repo}',
    repo,
  );

  /** The blob at `path` on `ref`, or undefined when it is not a file. */
  const fileSha = async (path: string, ref: string) => {
    const { data } = await asInstallation(
      'GET /repos/{owner}/{repo}/contents/{path}',
      { ...repo, path, ref },
    );
    return !Array.isArray(data) && data.type === 'file' ? data.sha : undefined;
  };

  return {
    getRepositoryIdentity: () =>
      Promise.resolve({
        id: repository.id,
        ownerId: repository.owner.id,
        defaultBranch: repository.default_branch,
      }),
    isWorkflowOnDefaultBranch: async (path, workflowSha) => {
      try {
        const workflow = await fileSha(path, workflowSha);
        return (
          workflow !== undefined &&
          workflow === (await fileSha(path, repository.default_branch))
        );
      } catch (error) {
        // Missing workflow on either ref means the blob is not trusted yet
        // (new file on a PR, deleted on default, etc.) — same skip as a
        // SHA mismatch. Do not treat this as "App not installed".
        if (error instanceof RequestError && error.status === 404) {
          return false;
        }
        throw error;
      }
    },
    mintRepositoryToken: async () => {
      const authentication = await auth({
        type: 'installation',
        installationId: installation.id,
        repositoryIds: [repository.id],
        permissions: {
          // Review posting and thread mutation only need these; contents
          // write is intentionally not granted on the exchanged token.
          contents: 'read',
          issues: 'write',
          pull_requests: 'write',
        },
      });
      return authentication.token;
    },
  };
}
