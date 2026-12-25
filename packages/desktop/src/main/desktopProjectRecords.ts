/** The desktop profile's ordered project selection, independent of project sessions. */
import { Effect, Result, Schema } from 'effect';

import type { CurrentValues, ValueFamily } from '@texra-ai/worldline/plugins';

/** How many closed projects File > Open Recent offers. */
const RECENT_PROJECT_LIMIT = 10;

/** The one profile value's key. */
const PROFILE = 'profile';

const ProjectListsSchema = Schema.Struct({
  remembered: Schema.Array(Schema.NonEmptyString),
  recent: Schema.Array(Schema.NonEmptyString),
});
type ProjectLists = typeof ProjectListsSchema.Type;

const sameLists = Schema.toEquivalence(ProjectListsSchema);

const showLast = (roots: readonly string[], active: string | undefined) =>
  active === undefined || roots.at(-1) === active
    ? roots
    : [...roots.filter((entry) => entry !== active), active];

/**
 * The desktop's remembered and recently closed projects, one value so one
 * write changes both lists; one row, keyed by the profile.
 */
const DESKTOP_PROJECTS: ValueFamily<ProjectLists> = Object.freeze({
  name: 'desktop-projects',
  schema: ProjectListsSchema,
});

/**
 * The remembered projects, on the process's handle on the global root.
 *
 * That root is the shared `~/.texra` this process already keeps its sessions
 * and update check in, not the Electron profile directory:
 * one handle per process, since a second root would mean a second connection
 * and a second change poll for one list.
 *
 * Two lists in one current value: `remembered` is what reopens at launch,
 * the one shown last; `recent` is the closed projects File > Open Recent
 * offers, the most recently closed first.
 *
 * A function of the global values the caller holds (`GlobalValues`), not a
 * read of the service: this module takes only types from the harness, so the
 * e2e seed can bundle it without the harness runtime.
 */
export const openDesktopProjectRecords = (values: CurrentValues) => {
  const update = (change: (lists: ProjectLists) => ProjectLists) =>
    values.modify(DESKTOP_PROJECTS, [PROFILE], ({ profile }) => {
      const next = change(profile ?? { remembered: [], recent: [] });
      return Result.succeed([next, { profile: next }] as const);
    });
  const withoutRecent = (recent: readonly string[], root: string) =>
    recent.filter((entry) => entry !== root);
  return {
    read: Effect.map(
      values.get(DESKTOP_PROJECTS, PROFILE),
      (stored) => stored ?? { remembered: [], recent: [] },
    ),
    // A restore only writes if checking the folders changed the selection.
    // A different process may have selected other folders during those checks.
    restore: (
      before: ProjectLists,
      kept: ProjectLists,
      active: string | undefined,
    ) => {
      const next = { ...kept, remembered: showLast(kept.remembered, active) };
      return sameLists(before, next)
        ? Effect.succeed(next)
        : update((current) => (sameLists(current, before) ? next : current));
    },
    remember: (root: string) =>
      update(({ remembered, recent }) => ({
        // Keep the last shown project last until the user switches projects.
        remembered: remembered.includes(root)
          ? remembered
          : remembered.toSpliced(-1, 0, root),
        recent: withoutRecent(recent, root),
      })),
    activate: (root: string) =>
      update(({ remembered, recent }) => ({
        remembered: showLast(remembered, root),
        recent,
      })),
    // A closed active project hands its place to the last shown project
    // still open. Choose it from the profile read under the write lock. A
    // pinned folder is not offered again among the recent ones.
    forget: (root: string, alternatives: readonly string[], pinned: boolean) =>
      update(({ remembered, recent }) => {
        const open = new Set(alternatives);
        const active = alternatives.length
          ? (remembered.findLast((candidate) => open.has(candidate)) ??
            alternatives.at(-1))
          : undefined;
        return {
          remembered: showLast(
            remembered.filter((entry) => entry !== root),
            active,
          ),
          recent: pinned
            ? withoutRecent(recent, root)
            : [root, ...withoutRecent(recent, root)].slice(
                0,
                RECENT_PROJECT_LIMIT,
              ),
        };
      }),
    clearRecent: update(({ remembered }) => ({ remembered, recent: [] })),
  };
};
