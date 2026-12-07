# Data shapes the 2026-12-05 audit verified and did not land

Date: 2026-12-05
Status: proposed
Origin: the 2026-12-05 scheduled data-structure audit, read on `main` at
`6cba3eb`. Its PR lists what landed, three of them open items of earlier
notes: `readResult` (`2026-12-04-data-shapes-left-open.md` item 2), the
`local` view input's struct (the same note, item 4) and the error log
payload's `model` (`2026-11-30-data-shapes-left-open.md` item 3, taken with
no `log` version: no build since `log` v3 wrote the key). Three read-only
scans covered the harness and llm, the app, and the four hosts; they
returned fifteen candidates, of which nine landed and the rest are below.
Each was checked against its producers and readers and held back for the
reason given.

## 1. `SessionCloseReport` has one field and no reader

`packages/harness/src/shared/schemas/opResults.ts`: `{ abandoned }`, the
answer of `Sessions.close` and `closeAll`
(`packages/harness/src/effect/processLayer.ts`). Every caller in the repo
discards it (`packages/desktop/src/main/index.ts`,
`packages/extension/src/extension.ts`,
`packages/texra/src/controllers/server/serve.ts`), and the close already
logs the ids (`packages/harness/src/controllers/session/sessionLayer.ts`).

Held back: the type is on the package's main entry, and its comment tells an
embedder not to treat a close with abandoned runs as complete disposal.
Whether the SDK promises that answer is the owner's call, as with
`Run.redirectedFrom`. About eight lines in six files.

Landed 2026-12-07: `Sessions.close` and `closeAll` answer `void` and the
type is gone; the close still logs the ids of the runs live past its budget.

## 2. The desktop command actions rename each command id

`packages/desktop/src/shared/desktopCommandSurface.ts`:
`DESKTOP_COMMAND_HANDLERS` maps each command id to one method of
`DesktopCommandActions`, whose one producer is the renderer's actions object
(`packages/desktop/src/renderer/main.ts`). An object keyed by command id
would delete the table and the interface, about twenty lines.

Held back: the method names (`showTerminal`) say what the action does where
an id (`TOGGLE_BOTTOM_BAR`) says which command asked, and the settings tab
commands share one method with an argument, so the keyed object needs an
intersection type. Not clearly simpler.

## 3. `SUBSCRIPTION_SECTIONS` repeats its key as `providerId`

`packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`:
each row's `providerId` is its key, held in step by a mapped `satisfies`.
The one consumer (`packages/texra/src/ui/settings/tabs/SubscriptionsTab.ts`)
holds the key.

Not taken: the element would take the id and look its own row up, which
moves the lookup and deletes about four lines. This audit removed the
status's own copy of the id (`SubscriptionAuthStatus.provider`).

## 4. Checked and refused

- `SubscriptionSignOutResult`
  (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`) is
  a one-field bag, but a bare `string | undefined` answer of a sign-out
  reads as its result, not as why a preference write failed.
- `DesktopWindowHooks` (`packages/desktop/src/main/desktopWindows.ts`) is one
  method through three layers; passing the function saves about five lines
  and loses the name of what the process lends a window.
- `ToolRowModel.isEdit`
  (`packages/harness/src/shared/transcript/toolRowModel.ts`) is derivable
  from the sections, but it is there so that no renderer decides it.
- `WebSearchPayloadSchema.query`
  (`packages/harness/src/shared/schemas/toolCard.ts`) is always set by its
  one producer, but it can be empty, so the readers' checks stay.
- `LaunchRoots`
  (`packages/texra/src/controllers/mainView/backend/MainViewRunLaunchController.ts`):
  a one-field parameter type whose callers pass whole roots.

## Still open from earlier notes

`2026-12-04-data-shapes-left-open.md` items 1 and 3;
`2026-12-03-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-shapes-left-open.md` items 1 and 2;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 3 to 5;
`2026-11-28-data-shapes-left-open.md` item 6 with `WorkbenchTab` as a union
on `kind` (`2026-11-20-data-shapes-left-open.md`);
`2026-11-25-data-shapes-left-open.md` item 3; `ExecResult.success`;
`ToolFileAttachment`'s three payload fields
(`2026-11-18-data-shapes-left-open.md`).
