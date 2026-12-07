# Unread fields the 2026-12-07 sweep verified and did not land

Date: 2026-12-07
Status: proposed
Origin: the Monday 2026-12-07 core-and-architecture sweep (data structures),
read on `main` at `ef400ae`, beside the same morning's data-structure audit
(its note is `2026-12-07-data-shapes-left-open.md`; what it lands is not
repeated here). Its PR removed fields nobody writes or reads
from stored rows, the SDK and llm surfaces, and the app and hosts. Earlier
notes were held back only because the change was to a stored row or a public
name. Those are taken now. Three scans (stored rows; public entries; the
app and hosts outside the UI) found the candidates below. Each was checked
against its producers and readers, then held back for the reason given.

## 1. A hook's outcome row stores what no code reads

`hook.outcome` stores `durationMs`, `exitCode`, `ignored`, `stderr`,
`plugin` and `hook`. All are written and none is read by code. They are what
an exported trace says a hook did, so dropping them is a decision about what
a trace keeps, not a cleanup.

## 2. Two CLI JSON fields restate another field

`CliHistoryDetails.outcome` restates `run?.outcome`, and `DoctorReport.ok`
follows from `checks`. Both are printed by `--output-format json`, so
dropping either changes a documented output.

## 3. `OverleafRemote.isOverleaf` is almost `host === 'git.overleaf.com'`

The two differ only for `https://git.overleaf.com/project/<id>`, which today
is treated as a self-hosted ShareLaTeX remote. Deriving the flag changes that
case and reaches the token code. It needs a decision on which reading is
right.

## 4. Checked and refused

- `CliModelPickerItem.disabled` equals `disabledReason != null`, but the
  `Select` component's item type requires `disabled`.
- `removeBestEffort`'s `recursive` option guards the callers that remove
  only files.
- `ResumeCommandOptions.outputFormat` and `.print` are set together by their
  one producer. A union deletes nothing.
- `EditorCapabilities` and `SetupPlatformShape` members are set together by
  today's producers. Each one is still a host capability gated on its own.
- `FoundProject.name` can be derived from `path`. It is computed in the host
  so the renderer decides nothing.
- `ToolIntentPayload.section` copies `script.call.section` so that a card can
  be drawn without reading another row.
- `StoredOriginSchema` is a loose string, unlike llm's `ModelOriginSchema`,
  so that stored turns outlive the adapters.
- `OpenOptions.persistent` and `answeredFromView` are not always set
  together.

## Still open from earlier notes

- `SkillLoadIssue.name` (`2026-12-06-data-shapes-left-open.md` item 3) is
  part of the CLI's `skills` NDJSON record.
- `SUBSCRIPTION_SECTIONS.providerId` (`2026-12-05-data-shapes-left-open.md`
  item 3) is a change inside the settings UI only.
- `RunChatInit` as a union (`2026-12-03-data-shapes-left-open.md` item 3) is
  in a TUI file.
- `FactKind.fork` (`2026-11-30-data-shapes-left-open.md` item 2): removed by
  the same morning's data-structure audit, in a commit of its own for the
  owner to keep or drop.
