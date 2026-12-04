# One owner per fact: what the 2026-12-04 ownership sweep left open

Date: 2026-12-04
Status: proposed

## Names and capabilities

The problem: a name format, a prefix or a capability table was written or
read at several sites, each with its own literal or pattern.

Landed, one commit each:

- `<plugin>:<name>` is built by `qualifiedName` and split by
  `splitQualifiedName` (`packages/harness/src/shared/schemas/skillName.ts`):
  the program reader, the skill loader, the plugin agent reader,
  `programOrigin` and `QualifiedSkillNameSchema` read them.
- The `builtIn:` specifier is `scriptModuleSpecifier` and
  `ScriptModuleSpecifierSchema` (`packages/harness/src/shared/schemas/runRecords.ts`):
  the step's module table, a listed program's import, `describeTool` and
  the goal strategy setting read them.
- "The run has saved steps" is `hasSavedSteps`
  (`packages/harness/src/shared/session/sessionView.ts`), read by
  `acceptsFollowUp`, `runActions` and the app's `runStatusKey`.
- Fix: the protocol table (`packages/llm/src/protocol.ts`) decides which
  images a turn takes, its types and Responses' still-GIF rule;
  `takesImageType` answers before the bytes are read and `takesImageInput`
  with them. The three codecs and `storedMediaPart` read it, so a
  multi-frame GIF on Responses is a skipped attachment, not a failed turn.
- `mcp__<server>__<tool>` is joined, split and matched as a wildcard in
  `packages/harness/src/shared/tools/toolDisplayName.ts` alone
  (`MCP_NAME_SEPARATOR`, `joinMcpToolName`, `isMcpServerWildcard`).
- A plugin's MCP server name is `pluginServerName`
  (`packages/harness/src/common/plugins/pluginManifest.ts`), and the trust
  review strips the prefix it builds instead of matching `/^plugin_[^_]+_/`.

Open:

1. **An image the history holds is not asked about again after a model
   switch.** `storedMediaPart` asks the table when a message or a result
   enters the history; a later switch to another protocol replays those
   parts as they are (`providerMessages`,
   `packages/harness/src/agent/runtime/providerMessages.ts:346`), so a
   multi-frame GIF an Anthropic turn took still fails the next Responses
   turn in its codec, as a HEIC a Google turn took fails an Anthropic one.
   The resolution there is the one place every request's bytes enter, but
   a part replaced there would no longer match its rows for the recorded
   request check (`packages/harness/src/agent/runtime/run/recordedRequest.ts`).
2. **The Anthropic codec narrows the taken type twice.** It asks
   `takesImageInput` and then `Schema.is(ImageMimeTypeSchema)` only to give
   the SDK its literal type (`packages/llm/src/api/anthropicMessages.ts:78`).
   A row typed by protocol would let the table answer with the narrowed
   type; that is a generic over the table for one caller.
3. **`provides` words are built in one file and read in another.**
   `contributions` writes `<word>:<name>`
   (`packages/harness/src/tools/nativePlugins.ts:247`); the native entry's
   `CONTRIBUTION` pattern, `PROVIDES_WORDS` and `describeProvides`
   (`packages/harness/src/common/plugins/nativeEntry.ts:74`) read it. One
   builder beside `NAMED_KINDS` would close it; left as one cross-file
   builder.

Changes a reviewer should see:

- The Google codec now refuses an image type outside its row (anything but
  PNG, JPEG, WEBP, GIF, HEIC, HEIF, BMP and TIFF) before the request. The
  harness never offers one, so only a direct `@texra-ai/llm` caller sees it.
- The Anthropic codec reads an image's type lowercased, as the table does.
- A follow-up's attachment is read before its type is refused, so a missing
  file of an unsupported type reports the read, not the type.
- `takesImageInput` takes the image (`{ mimeType, base64 }`), and
  `takesImageType` is new: both on the llm package's public surface.

Checked and left:

- **Prose that names a format** (`own:<name>` in the `program` tool's
  description, `ProgramTool.ts:54`; `loaded as <plugin>:<name>` in the
  trust review, `pluginTrust.ts:150`; `builtIn:<name>` in the setting's
  description, `stateSettings.ts:179`): text for a reader, not a build.
- **`plugin:<name>` and `mcp:<server>` plugin ids** already have one
  builder each (`installedPluginId`, `mcpPluginId`) and nothing cuts them.
- **`claude:<tool>`** (`packages/texra/src/tools/agentCli/claudeAgentShared.ts:202`)
  is read only by the display's generic namespace cut.
- **A colon in a plugin's name** cannot happen: the manifest's name is a
  skill name (`pluginManifest.ts:531`), so splitting a qualified name at
  its first colon is exact.
