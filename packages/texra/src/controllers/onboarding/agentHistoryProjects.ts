/** Find local project folders on request. Only folder names, session
 * counts and activity times leave the scanner. */
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  Clock,
  Effect,
  FileSystem,
  Option,
  Path,
  Result,
  Schema,
  Sink,
  Stream,
  Struct,
} from 'effect';
import { systemError, type PlatformError } from 'effect/PlatformError';
import { ensureError } from '@texra-ai/worldline/schemas';

import {
  agentHome,
  canonicalizeWorkspaceRoot,
  readHomeDirectory,
  isPathWithin,
  listedEntryGone,
  meansAbsent,
  statIfPresent,
} from '@texra-ai/worldline/node';
import { logFailure } from '@texra-ai/worldline/plugins';
import {
  projectName,
  type FoundProject,
  type HistorySource,
} from '@texra/shared/session/hostSnapshot';
import { formatRelativeTime, ageOf } from '@ui/copy/format';

const CHANNEL = 'Agent History';

/** How much of a session file is read for its folder: its first records. */
const HEAD_BYTES = 256 * 1024;
const HEAD_RECORDS = 40;
/** The sessions read from each agent, newest first: a folder last used before these
 *  is not one a first run needs offered. */
const MAX_SESSIONS = 2000;
/** The Claude Code sessions tried for a history folder's directory before
 *  the folder is left out. */
const MAX_FOLDER_TRIES = 3;
const READ_CONCURRENCY = 16;
/** A folder used this recently and this often, or this recently and a
 *  project in Orca, is checked to begin with. */
const SUGGESTED_WITHIN_MS = 30 * 86_400_000;
const SUGGESTED_MIN_SESSIONS = 3;
const MAX_LISTED = 100;

/** The fields of a session record that say where the session ran. Claude
 *  Code writes `cwd` on its records; Codex opens a session with a
 *  `session_meta` record whose `payload` holds it, and marks a subagent's
 *  session by an object `source`. */
const SessionRecordSchema = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.optional(Schema.String),
    cwd: Schema.optional(Schema.String),
    payload: Schema.optional(
      Schema.Struct({
        cwd: Schema.optional(Schema.String),
        source: Schema.optional(Schema.Unknown),
      }),
    ),
  }),
);
type SessionRecord = typeof SessionRecordSchema.Type;
// A session file is another program's: a record of another shape (a
// summary line, a line cut off at the head's end) says nothing about the
// folder and is passed over.
const decodeRecord = Schema.decodeUnknownOption(SessionRecordSchema);

const nonEmpty = (folder: string | undefined): string | undefined =>
  folder === undefined || folder.trim() === '' ? undefined : folder;

interface Session {
  readonly file: string;
  readonly modifiedMs: number;
}

/** The sessions one folder was used in, by one agent. */
interface FolderUse {
  readonly folder: string;
  readonly source: HistorySource;
  readonly sessions: number;
  readonly lastActiveMs: number;
}

const kimiState = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      workDir: Schema.String,
    }),
  ),
);
const grokSummary = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      info: Schema.Struct({ cwd: Schema.String }),
      session_kind: Schema.optional(Schema.String),
    }),
  ),
);
const workspaceUris = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

/** Query only folder metadata in another app's index. Closing immediately
 * releases the read transaction even when the file has an unfamiliar schema. */
function readIndex(file: string, sql: string) {
  return Effect.try({
    try: () => {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        db.exec('PRAGMA trusted_schema = OFF');
        return db.prepare(sql).all();
      } finally {
        db.close();
      }
    },
    catch: (cause) =>
      systemError({
        _tag: 'InvalidData',
        module: 'SQLite',
        method: 'readIndex',
        pathOrDescriptor: file,
        description: ensureError(cause).message,
        cause,
      }),
  });
}

/** Existing folders, most recent first. Each provider can be unavailable
 * independently, and an absent installation contributes no folders. */
export const findAgentHistoryProjects = Effect.fn('findAgentHistoryProjects')(
  function* (openFolders: readonly string[]) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* Effect.fromResult(readHomeDirectory());
    const claudeHome = yield* agentHome('CLAUDE_CONFIG_DIR', '.claude', home);
    const codexHome = yield* agentHome('CODEX_HOME', '.codex', home);

    const kimiHome = yield* agentHome('KIMI_CODE_HOME', '.kimi-code', home);
    const grokHome = yield* agentHome('GROK_HOME', '.grok', home);
    const opencodeHome = path.join(
      yield* agentHome('XDG_DATA_HOME', '.local/share', home),
      'opencode',
    );
    const gravityHomes = [
      'antigravity',
      'antigravity-cli',
      'antigravity-ide',
    ].map((name) => path.join(home, '.gemini', name));
    // Orca keeps its state where its platform keeps an app's data.
    const orcaHome = path.join(
      yield* process.platform === 'darwin'
        ? Effect.succeed(path.join(home, 'Library', 'Application Support'))
        : process.platform === 'win32'
          ? agentHome('APPDATA', path.join('AppData', 'Roaming'), home)
          : agentHome('XDG_CONFIG_HOME', '.config', home),
      'orca',
    );
    const agentHomes = [
      // Where Orca puts the worktrees it makes, unless told otherwise.
      path.join(home, 'orca', 'workspaces'),
      claudeHome,
      codexHome,
      kimiHome,
      grokHome,
      opencodeHome,
      ...gravityHomes,
    ];

    /** A directory's entries, newest name last; none when it is not there. */
    const list = (directory: string) =>
      fs.readDirectory(directory).pipe(
        Effect.map((names) => names.toSorted()),
        Effect.catchIf(meansAbsent, () => Effect.succeed<string[]>([])),
      );
    /** A listed session file with when it was last written, unless it went
     *  away since it was listed. */
    const sessionAt = (file: string) =>
      fs.stat(file).pipe(
        Effect.map((info): Session[] =>
          info.type === 'File'
            ? [
                {
                  file,
                  modifiedMs: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
                },
              ]
            : [],
        ),
        Effect.catchIf(listedEntryGone, () => Effect.succeed<Session[]>([])),
      );
    const sessionsAt = (files: readonly string[]) =>
      Effect.forEach(files, sessionAt, { concurrency: READ_CONCURRENCY }).pipe(
        Effect.map((found) =>
          found.flat().toSorted((a, b) => b.modifiedMs - a.modifiedMs),
        ),
      );
    /** Stop at the first record that decides the folder. Count even malformed
     *  lines against the limit, but decode only one at a time so a single
     *  filesystem read need not parse any later messages in the same block. */
    const head = (file: string, matches: (record: SessionRecord) => boolean) =>
      fs.stream(file, { bytesToRead: HEAD_BYTES, chunkSize: 32 * 1024 }).pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.take(HEAD_RECORDS),
        Stream.run(
          Sink.reduceWhile<Option.Option<SessionRecord>, string>(
            Option.none,
            Option.isNone,
            (_, line) => Option.filter(decodeRecord(line), matches),
          ),
        ),
        Effect.map(Option.getOrUndefined),
        Effect.catchIf(meansAbsent, () => Effect.undefined),
      );

    // Claude Code keeps one folder of sessions per directory they started
    // in, named after it, so the newest session that names the directory
    // answers for the folder.
    const claudeUses = Effect.gen(function* () {
      const projects = path.join(claudeHome, 'projects');
      const uses = yield* Effect.forEach(
        yield* list(projects),
        Effect.fnUntraced(function* (name) {
          const directory = path.join(projects, name);
          const sessions = yield* sessionsAt(
            (yield* list(directory))
              .filter((entry) => entry.endsWith('.jsonl'))
              .map((entry) => path.join(directory, entry)),
          );
          const newest = sessions[0];
          if (newest === undefined) return [];
          const folder = yield* Effect.findFirstFilter(
            sessions.slice(0, MAX_FOLDER_TRIES),
            ({ file }) =>
              Effect.map(
                head(file, ({ cwd }) => nonEmpty(cwd) !== undefined),
                (record) => Result.fromNullishOr(record?.cwd, () => undefined),
              ),
          );
          return Option.match(folder, {
            onNone: (): FolderUse[] => [],
            onSome: (found): FolderUse[] => [
              {
                folder: found,
                source: 'claude-code',
                sessions: sessions.length,
                lastActiveMs: newest.modifiedMs,
              },
            ],
          });
        }),
        { concurrency: READ_CONCURRENCY },
      );
      return uses.flat();
    });

    // Codex files its sessions by day, `sessions/<year>/<month>/<day>/`.
    // Older ones it compresses (`.jsonl.zst`), and those are not read.
    const codexUses = Effect.gen(function* () {
      const files: string[] = [];
      const newestFirst = (directory: string) =>
        Effect.map(list(directory), (names) =>
          names.toReversed().map((name) => path.join(directory, name)),
        );
      const root = path.join(codexHome, 'sessions');
      // No older day, month or year is listed once the newest sessions
      // fill the allowance.
      const full = () => files.length >= MAX_SESSIONS;
      for (const year of yield* newestFirst(root)) {
        if (full()) break;
        for (const month of yield* newestFirst(year)) {
          if (full()) break;
          for (const day of yield* newestFirst(month)) {
            if (full()) break;
            files.push(
              ...(yield* newestFirst(day)).filter((file) => {
                const name = path.basename(file);
                return name.startsWith('rollout-') && name.endsWith('.jsonl');
              }),
            );
          }
        }
      }
      const sessions = yield* sessionsAt(files.slice(0, MAX_SESSIONS));
      const uses = yield* Effect.forEach(
        sessions,
        ({ file, modifiedMs }) =>
          Effect.map(
            head(file, ({ type }) => type === 'session_meta'),
            (record): FolderUse[] => {
              // A subagent's session belongs to its parent, even if a later
              // record in the file names a different folder.
              const source = record?.payload?.source;
              if (typeof source === 'object' && source !== null) return [];
              const folder = nonEmpty(record?.payload?.cwd);
              return folder === undefined
                ? []
                : [
                    {
                      folder,
                      source: 'codex',
                      sessions: 1,
                      lastActiveMs: modifiedMs,
                    },
                  ];
            },
          ),
        { concurrency: READ_CONCURRENCY },
      );
      return uses.flat();
    });

    // Both tools group sessions by folder. Read the actual path from
    // metadata because the directory name may be hashed or truncated.
    const grouped = (source: 'kimi-code' | 'grok', root: string) =>
      Effect.gen(function* () {
        const groups = path.join(root, 'sessions');
        const files = yield* Effect.forEach(
          yield* list(groups),
          Effect.fnUntraced(function* (group) {
            const directory = path.join(groups, group);
            return (yield* list(directory)).map((id) =>
              path.join(
                directory,
                id,
                source === 'grok' ? 'summary.json' : 'state.json',
              ),
            );
          }),
          { concurrency: READ_CONCURRENCY },
        );
        const sessions = yield* sessionsAt(files.flat());
        const rows = yield* Effect.forEach(
          sessions.slice(0, MAX_SESSIONS),
          ({ file, modifiedMs }) =>
            fs.readFileString(file).pipe(
              Effect.map((content): FolderUse[] => {
                const summary =
                  source === 'grok'
                    ? Option.getOrUndefined(grokSummary(content))
                    : undefined;
                const folder =
                  source === 'grok'
                    ? summary?.info.cwd
                    : Option.getOrUndefined(kimiState(content))?.workDir;
                return folder && summary?.session_kind !== 'subagent'
                  ? [{ source, folder, sessions: 1, lastActiveMs: modifiedMs }]
                  : [];
              }),
              Effect.catchIf(listedEntryGone, () => Effect.succeed([])),
            ),
          { concurrency: READ_CONCURRENCY },
        );
        return rows.flat();
      });

    const antigravity = Effect.gen(function* () {
      // The desktop and CLI may index the same conversation. The first
      // workspace is the launch folder, later ones can be scratch folders.
      const sessions = new Map<string, FolderUse>();
      for (const directory of gravityHomes) {
        const file = path.join(directory, 'conversation_summaries.db');
        if (!(yield* statIfPresent(fs, file))) continue;
        const rows = yield* readIndex(
          file,
          `SELECT conversation_id,workspace_uris,unixepoch(last_modified_time)*1000 AS at
           FROM conversation_summaries WHERE nesting_depth=0 AND workspace_uris <> ''
           ORDER BY last_modified_time DESC LIMIT ${MAX_SESSIONS}`,
        );
        for (const row of rows) {
          const uri = Option.getOrUndefined(
            workspaceUris(row.workspace_uris),
          )?.[0];
          if (
            !uri ||
            typeof row.conversation_id !== 'string' ||
            typeof row.at !== 'number'
          )
            continue;
          const url = URL.parse(uri);
          if (url?.protocol !== 'file:' || url.hostname) continue;
          const folder = Result.getOrUndefined(
            Result.try(() => fileURLToPath(url)),
          );
          if (!folder) continue;
          const prior = sessions.get(row.conversation_id);
          if (!prior || prior.lastActiveMs < row.at)
            sessions.set(row.conversation_id, {
              folder,
              source: 'antigravity',
              sessions: 1,
              lastActiveMs: row.at,
            });
        }
      }
      return [...sessions.values()];
    });
    const opencode = Effect.gen(function* () {
      const file = path.join(opencodeHome, 'opencode.db');
      if (!(yield* statIfPresent(fs, file))) return [];
      const rows = yield* readIndex(
        file,
        `SELECT directory, count(*) AS sessions, max(time_updated) AS at
         FROM session WHERE parent_id IS NULL GROUP BY directory ORDER BY at DESC LIMIT ${MAX_SESSIONS}`,
      );
      return rows.flatMap(({ directory, sessions, at }): FolderUse[] =>
        typeof directory === 'string' &&
        typeof sessions === 'number' &&
        typeof at === 'number'
          ? [
              {
                folder: directory,
                source: 'opencode',
                sessions,
                lastActiveMs: at,
              },
            ]
          : [],
      );
    });
    // A project a person added to Orca, last used when one of its worktrees
    // was. Projects on another machine are left out.
    const orca = Effect.gen(function* () {
      const profiles = path.join(orcaHome, 'profiles');
      const uses = yield* Effect.forEach(
        yield* list(profiles),
        Effect.fnUntraced(function* (profile) {
          const file = path.join(profiles, profile, 'profile-state.db');
          if (!(yield* statIfPresent(fs, file))) return [];
          const rows = yield* readIndex(
            file,
            `SELECT repo.value->>'path' AS path,
                    max(repo.value->>'addedAt', coalesce((
                      SELECT max(payload->>'lastActivityAt')
                      FROM profile_state_document_parts
                      WHERE domain='worktreeMeta'
                        AND instr(part_key->>0, (repo.value->>'id') || '::')=1
                    ), 0)) AS at
             FROM profile_state_documents, json_each(payload) AS repo
             WHERE domain='repos' AND repo.value->>'connectionId' IS NULL
               AND coalesce(repo.value->>'executionHostId','local')='local'`,
          );
          return rows.flatMap(({ path: folder, at }): FolderUse[] =>
            typeof folder === 'string' && typeof at === 'number'
              ? [{ folder, source: 'orca', sessions: 0, lastActiveMs: at }]
              : [],
          );
        }),
      );
      return uses.flat();
    });
    const scans: Record<
      HistorySource,
      Effect.Effect<FolderUse[], PlatformError>
    > = {
      'claude-code': claudeUses,
      codex: codexUses,
      'kimi-code': grouped('kimi-code', kimiHome),
      grok: grouped('grok', grokHome),
      antigravity,
      opencode,
      orca,
    };
    const unavailable: HistorySource[] = [];
    const uses = yield* Effect.forEach(
      Struct.keys(scans),
      (source) =>
        scans[source].pipe(
          Effect.catch((cause) => {
            unavailable.push(source);
            return logFailure(
              CHANNEL,
              'Could not read ' + source + ' history',
            )(cause).pipe(Effect.as<FolderUse[]>([]));
          }),
        ),
      { concurrency: 'unbounded' },
    );
    const open = new Set(openFolders);
    const byFolder = new Map<
      string,
      {
        sources: Set<HistorySource>;
        sessions: number;
        lastActiveMs: number;
      }
    >();
    for (const use of uses.flat()) {
      if (!path.isAbsolute(use.folder)) continue;
      const resolved = path.resolve(use.folder);
      // Open folders are canonical, and a history keeps the folder as its
      // agent spelled it (through a link, or a `c:` drive), so a found folder
      // is keyed the same way. One that cannot be resolved keeps its
      // spelling; the stat below says why it is not offered.
      const folder = Result.getOrElse(
        Result.try(() => canonicalizeWorkspaceRoot(resolved)),
        () => resolved,
      );
      const seen = byFolder.get(folder);
      if (seen !== undefined) {
        seen.sources.add(use.source);
        seen.sessions += use.sessions;
        seen.lastActiveMs = Math.max(seen.lastActiveMs, use.lastActiveMs);
        continue;
      }
      // The home directory and an agent's own files (a worktree it made for
      // itself among them) are where a session ran, not a project.
      if (
        resolved === home ||
        open.has(folder) ||
        resolved === path.dirname(resolved) ||
        agentHomes.some((root) => isPathWithin(root, resolved)) ||
        resolved.split(path.sep).includes('.claude')
      )
        continue;
      byFolder.set(folder, {
        sources: new Set([use.source]),
        sessions: use.sessions,
        lastActiveMs: use.lastActiveMs,
      });
    }

    const now = yield* Clock.currentTimeMillis;
    const mostRecentFirst = [...byFolder].toSorted(
      ([, a], [, b]) => b.lastActiveMs - a.lastActiveMs,
    );
    // A folder since deleted or moved is not offered. One that cannot be
    // looked at (no permission) could not be opened either: it is left out,
    // and the log says why.
    const projects = yield* Stream.fromIterable(mostRecentFirst).pipe(
      Stream.mapEffect(
        ([folder, use]) =>
          statIfPresent(fs, folder).pipe(
            Effect.map((info): FoundProject | undefined =>
              info?.type === 'Directory'
                ? {
                    path: folder,
                    name: projectName(folder),
                    sources: [...use.sources].toSorted(),
                    sessions: use.sessions,
                    lastActive: formatRelativeTime(
                      ageOf(use.lastActiveMs, now),
                    ),
                    suggested:
                      now - use.lastActiveMs <= SUGGESTED_WITHIN_MS &&
                      (use.sources.has('orca') ||
                        use.sessions >= SUGGESTED_MIN_SESSIONS),
                  }
                : undefined,
            ),
            Effect.catch((cause) =>
              logFailure(
                CHANNEL,
                `Leaving ${folder} out of the found projects: it could not be read`,
              )(cause).pipe(Effect.as(undefined)),
            ),
          ),
        { concurrency: READ_CONCURRENCY },
      ),
      Stream.filter((project) => project !== undefined),
      // Stop after enough folders still exist to fill the list.
      Stream.take(MAX_LISTED),
      Stream.runCollect,
    );
    return { projects, unavailable };
  },
);
