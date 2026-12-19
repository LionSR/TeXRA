/**
 * The log channel of the host-neutral LaTeX command-line tools: tex-fmt,
 * latexindent, texcount and the TikZ picture compiles log under this one
 * name, so their lines read as one family. latexdiff logs under its
 * caller's channel. The string is shown in the log, so it lives here once
 * rather than drifting across the sites.
 */
export const LATEX_COMMANDS_CHANNEL = 'LaTeXCommands';
