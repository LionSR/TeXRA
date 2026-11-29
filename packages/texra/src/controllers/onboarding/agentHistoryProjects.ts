/**
 * The folders a person worked in with Claude Code and Codex, read from the
 * session files each keeps under its home: the welcome page offers to open
 * them as projects, so a first run starts from the folders already in use.
 *
 * Only where a session ran is read, never what was said in it: a session
 * file's first records name its working directory, and the rest of the file
 * is left unread. The read happens once the user asks for it
 * (`HostSnapshotSource.findProjects`).
 */
import {
  Clock,
  Config,
  Effect,
  FileSystem,
  Option,
  Path,
  Result,
  Schema,
  Stream,
} from 'effect';
import type { PlatformError } from 'effect/PlatformError';

import {
  homeDirectory,
  isPathWithin,
  listedEntryGone,
  meansAbsent,
} from '@texra-ai/worldline/node';
import { logFailure } from '@texra-ai/worldline/plugins';
import {
  projectName,
  type FoundProject,
  type HistorySource,
} from '@texra/shared/session/hostSnapshot';
import { formatRelativeTime } from '@ui/copy/format';

const CHANNEL = 'Agent History';

/** How much of a session file is read for its folder: its first records. */
const HEAD_BYTES = 256 * 1024;
const HEAD_RECORDS = 40;
/** The Codex sessions read, newest first: a folder last used before these
 *  is not one a first run needs offered. */
const MAX_CODEX_SESSIONS = 2000;
/** The Claude Code sessions tried for a history folder's directory before
 *  the folder is left out. */
const MAX_FOLDER_TRIES = 3;
const READ_CONCURRENCY = 16;
/** A folder used this recently and this often is checked to begin with. */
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

/** Where a Claude Code session ran: the first record that says. */
function claudeFolder(records: readonly SessionRecord[]): string | undefined {
  return records.map(({ cwd }) => nonEmpty(cwd)).find((cwd) => cwd != null);
}

/** Where a Codex session ran, or nothing for a subagent's session: its
 *  folder is the session's that started it, which is counted itself. */
function codexFolder(records: readonly SessionRecord[]): string | undefined {
  const meta = records.find(({ type }) => type === 'session_meta');
  const source = meta?.payload?.source;
  if (typeof source === 'object' && source !== null) return undefined;
  return nonEmpty(meta?.payload?.cwd);
}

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

/**
 * The folders in Claude Code's and Codex's session history that still
 * exist, the most recently used first. A home that is not there (the agent
 * was never used) contributes nothing; a history that cannot be read fails.
 */
export const findAgentHistoryProjects = Effect.fn('findAgentHistoryProjects')(
  function* (): Effect.fn.Return<
    readonly FoundProject[],
    PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* homeDirectory;
    if (home === undefined) return [];
    /** An agent's home: where its variable says, a leading `~` read as the
     *  home directory as the agents read it, else its folder under home. */
    const agentHome = (variable: string, fallback: string) =>
      Config.String(variable).pipe(
        Config.option,
        Effect.orDie,
        Effect.map((set) => {
          const named = Option.getOrUndefined(set)?.trim();
          if (!named) return path.join(home, fallback);
          return path.resolve(
            named === '~' || /^~[\\/]/.test(named)
              ? path.join(home, named.slice(1))
              : named,
          );
        }),
      );
    const claudeHome = yield* agentHome('CLAUDE_CONFIG_DIR', '.claude');
    const codexHome = yield* agentHome('CODEX_HOME', '.codex');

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
                  modifiedMs: Option.match(info.mtime, {
                    onNone: () => 0,
                    onSome: (mtime) => mtime.getTime(),
                  }),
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
    /** A session file's first records. */
    const head = (file: string) =>
      fs.stream(file, { bytesToRead: HEAD_BYTES }).pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.take(HEAD_RECORDS),
        Stream.runCollect,
        Effect.map((lines) =>
          lines.flatMap((line) => Option.toArray(decodeRecord(line))),
        ),
        Effect.catchIf(meansAbsent, () => Effect.succeed<SessionRecord[]>([])),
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
              Effect.map(head(file), (records) => {
                const found = claudeFolder(records);
                return found === undefined
                  ? Result.fail(undefined)
                  : Result.succeed(found);
              }),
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
      const full = () => files.length >= MAX_CODEX_SESSIONS;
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
      const sessions = yield* sessionsAt(files.slice(0, MAX_CODEX_SESSIONS));
      const uses = yield* Effect.forEach(
        sessions,
        ({ file, modifiedMs }) =>
          Effect.map(head(file), (records): FolderUse[] => {
            const folder = codexFolder(records);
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
          }),
        { concurrency: READ_CONCURRENCY },
      );
      return uses.flat();
    });

    const [claude, codex] = yield* Effect.all([claudeUses, codexUses], {
      concurrency: 'unbounded',
    });
    const byFolder = new Map<
      string,
      {
        sources: Set<HistorySource>;
        sessions: number;
        lastActiveMs: number;
      }
    >();
    for (const use of [...claude, ...codex]) {
      const folder = path.resolve(use.folder);
      // The home directory and an agent's own files (a worktree it made for
      // itself among them) are where a session ran, not a project.
      if (
        folder === home ||
        isPathWithin(claudeHome, folder) ||
        isPathWithin(codexHome, folder) ||
        folder.split(path.sep).includes('.claude')
      )
        continue;
      const seen = byFolder.get(folder);
      if (seen === undefined) {
        byFolder.set(folder, {
          sources: new Set([use.source]),
          sessions: use.sessions,
          lastActiveMs: use.lastActiveMs,
        });
        continue;
      }
      seen.sources.add(use.source);
      seen.sessions += use.sessions;
      seen.lastActiveMs = Math.max(seen.lastActiveMs, use.lastActiveMs);
    }

    const now = yield* Clock.currentTimeMillis;
    const mostRecentFirst = [...byFolder].toSorted(
      ([, a], [, b]) => b.lastActiveMs - a.lastActiveMs,
    );
    // A folder since deleted or moved is not offered. One that cannot be
    // looked at (no permission) could not be opened either: it is left out,
    // and the log says why.
    const existing = yield* Effect.forEach(
      mostRecentFirst,
      ([folder, use]) =>
        fs.stat(folder).pipe(
          Effect.map((info): FoundProject[] =>
            info.type === 'Directory'
              ? [
                  {
                    path: folder,
                    name: projectName(folder),
                    sources: [...use.sources].toSorted(),
                    sessions: use.sessions,
                    lastActive: formatRelativeTime(use.lastActiveMs, now),
                    suggested:
                      now - use.lastActiveMs <= SUGGESTED_WITHIN_MS &&
                      use.sessions >= SUGGESTED_MIN_SESSIONS,
                  },
                ]
              : [],
          ),
          Effect.catchIf(meansAbsent, () => Effect.succeed<FoundProject[]>([])),
          Effect.catch((cause) =>
            logFailure(
              CHANNEL,
              `Leaving ${folder} out of the found projects: it could not be read`,
            )(cause).pipe(Effect.as<FoundProject[]>([])),
          ),
        ),
      { concurrency: READ_CONCURRENCY },
    );
    // Cut to the list's length only now, so folders that are gone never
    // take the place of older ones that are still there.
    return existing.flat().slice(0, MAX_LISTED);
  },
);
