# The evening design sweep: open items

Date: 2026-12-07
Status: proposed
Origin: the scheduled evening core-and-architecture sweep. Each evening
from 2026-11-27 to 2026-12-07 it read a few areas of the tree (the run
loop, child runs, session storage, approvals, the transcript, settings,
plugins and MCP, the model options, the llm codecs, the background service,
the GUI hosts, the CLI), landed what it could and recorded the rest. This
note replaces the eleven daily notes, whose text is in git history. Every
item below was checked against the tree when the notes were merged; an item
whose code was gone or already fixed was dropped.

## Open

### Ready to take

These need no design decision. Most were held back only because the file
belonged to another sweep that evening.

2. **`texra config edit` restates the headless-flag rejection.**
   `onHeadlessFlags` (`packages/cli/src/commands/_helpers/cliCommand.ts`)
   takes `'reject'` or a scripting form. `config edit`
   (`packages/cli/src/commands/config.ts`) passes a function that throws
   its own `CliUsageError`, because the `'reject'` message names only the
   leaf command (`texra edit`). Giving `selectCliCommand` the command's
   full path lets `config edit` pass `'reject'` and deletes the function.

### Session storage and reads

18. **"The store was moved aside" is said by each host, with an option for
    it.** `LocalSession.storeMovedAside` is read and worded in four places:
    the GUI windows
    (`packages/texra/src/controllers/session/openProjectSession.ts`, a
    warning), the background service
    (`packages/texra/src/controllers/server/serve.ts`, a log line and a
    `requestShowInstruction` notice), the CLI's platform
    (`packages/cli/src/runtime/platform/initPlatform.ts`, stderr) and the
    chat TUI (`packages/cli/src/chat/tui/runChatTui.tsx`, a transcript
    notice), which the platform's `presentsStoreMovedAside` option (set by
    `packages/cli/src/commands/chat.ts` and
    `packages/cli/src/commands/setup.ts`) keeps from printing twice. Every
    local open goes through `openLocalSession`, and a session's notices
    already wait for the next host that presents. Proposed:
    `openLocalSession` emits the notice once, as the service does, and the
    four readers and the option go. It changes what a host shows: a GUI
    window's warning becomes an instruction notice, a headless CLI command
    prints it through its presentation host (an NDJSON record in NDJSON
    mode), and a command that attaches no host never shows it.

### The transcript and tool calls

20. **Three spellings of a finished script call, and two readings of where
    a call stands.** The delivery and the `executions` tool read a status
    from rows (`statusOf` in
    `packages/harness/src/agent/runtime/scriptRun.ts`, which says
    `completed`); the transcript reads a longer one from cards (`statusOf`
    in `packages/harness/src/shared/transcript/scriptStage.ts`, which says
    `finished`); the stored tally says `ok` (`ScriptTallySchema`,
    `packages/harness/src/shared/schemas/scriptDelivery.ts`) and so does
    the model's text ("6 ok"). The tally is stored and the stage's word is
    keyed in the UI copy, so one spelling is a copy decision.
21. **`TranscriptText` is a one-field wrapper.**
    (`packages/harness/src/shared/transcript/transcriptText.ts`.) It holds
    `full` alone, and every reader writes `.full`. It stays an object
    because the terminal keys its sanitized copies by the text object
    (`SAFE_TEXT_CACHE`,
    `packages/cli/src/chat/tui/render/transcriptRowLines.ts`), which a
    string cannot be in a `WeakMap`. Proposed: rows carry strings, and the
    terminal sanitizes per paint or keys a bounded cache by row id. A
    public `./transcript` change across about forty reads; it needs the
    terminal's paint cost measured first.
22. **The run's latest line and a script call's error are read off the
    call's log, beside the row model's own reading.** The latest line calls
    `toolCallTexts(row.log).headerSummary`
    (`packages/harness/src/shared/session/transcriptReads.ts`) on every
    update for each tool row it walks, and the script stage takes
    `toolCallTexts(row.log).errorText`
    (`packages/harness/src/shared/transcript/scriptStage.ts`), where the
    row model already holds `headerPreview` and `errorPreview`
    (`packages/harness/src/shared/transcript/toolRowModel.ts`). The texts
    differ: the header preview leads with a bash call's description and
    cuts a summary where it quotes output, and the error preview leaves out
    a rejection a person gave with feedback. Decide whether the latest line
    should be the header preview and the stage's error the row's; then
    there is one reading of each and the second `toolCallTexts` goes.

### Settings

40. **A settings-view placement names a snapshot that is never sent.** A
    row's `surfaces.settingsView`
    (`packages/texra/src/shared/settings/settingSurfaces.ts`) names the
    snapshot rebroadcast after a write, but `profile` and `models`
    (`SettingsViewSnapshot`,
    `packages/texra/src/shared/settingsView/settingsViewMessages.ts`) are
    no derived snapshot: no `UPDATE_SETTINGS_SNAPSHOT` carries them, and
    for those rows the value only says "this view may write it". Proposed:
    a placement says whether the view writes the row and, apart from that,
    which derived snapshot carries it. The reader that keys on it is the
    webview's number row
    (`packages/texra/src/ui/settings/components/shared/stateSettingRows.ts`).

### The background service and the hosts

41. **The terminal attaches to a task beside the session, not through
    it.** `watchTask`
    (`packages/texra/src/controllers/server/serviceSession.ts`) builds a
    second remote view over a raw client next to the window's
    `serviceSession` view, and `texra tasks send` and `stop`
    (`packages/cli/src/commands/tasks.ts`) and the chat's `/tasks`
    (`packages/cli/src/chat/tui/state/attachedTask.ts`) send
    `requestOnService` on that raw client. A `Session` for the task's
    project would make them one path; it needs that project's roots in the
    CLI and changes the terminal UI.
42. **The project key rides the host snapshot beside the session key.**
    `ProjectDisplaySchema`
    (`packages/texra/src/shared/session/hostSnapshot.ts`) carries `key`,
    the session's storage root, which every envelope already names. No
    progress-view component reads it; the desktop rail does
    (`packages/desktop/src/renderer/main.ts`,
    `packages/desktop/src/renderer/projectRail.ts`) while it holds the key
    from the shell's own state. Main stores the same record again beside
    the roots it is derived from
    (`packages/desktop/src/main/desktopProjects.ts`). Dropping `key` from
    the wire is a webview message change and touches the renderer. Saved
    project names are retired, so the display's name is the folder's.
