// Third-party imports
import { Context } from 'effect';

/** Which host the setup agent runs in, as the host names itself to
 *  `texraPlugins`; the environment probe reports it. */
export class SetupHost extends Context.Service<
  SetupHost,
  'vscode' | 'desktop' | 'cli'
>()('@texra-ai/texra/tools/SetupHost') {}
