---
created: 2026-12-19
status: proposed
---

# PRD: a TeXRA account that gates nothing

Baseline: `main` at `94087fae1` (2026-12-19). Paths are relative to the repo
root. The owner's direction of 2026-12-19: if sign-in returns it is its own
PR, apart from the
[Slack relay](./2026-12-19-attention-wakes-memory-and-slack.md), and this note
is to say what it would be.

This note recommends **not building it yet**. It records when it becomes
worth building and the shape it then takes, so that the work done before
then (the relay first) does not have to be redone.

## Problem

1.0 removed the TeXRA account: `texra login`, the sign-in in the VS Code
extension and the desktop app, the Account tab and the hosted agents. The
changelog's reason still holds: everything ships with the app and works
offline, and model calls run on the person's own key or subscription. What
the cloud knows of an install today is a random id on its usage batches
(`packages/texra/src/telemetry/UsageLogService.ts`).

An install is a computer, not a person. Three things belong to a person:

- **Paying TeXRA for something it hosts.** Nothing is sold today.
- **The same cloud-held thing on a second computer.** The only cloud-held
  thing proposed is the Slack mailbox, and Slack already says who the person
  is. Syncing notes or settings is not planned.
- **Asking for everything the cloud holds about them to be deleted.** With
  the relay that is a link and rows that live at most 24 hours, deleted by
  disconnecting Slack.

None of the three needs an account today.

## When to build it

When either becomes true:

1. TeXRA Cloud charges for something.
2. Something kept in the cloud has to follow a person across computers, and
   an identity the person already has (their Slack user) cannot carry it.

These are not reasons: counting usage by person, the Slack relay, making an
existing feature require sign-in, or having an email address to write to.

## Who it is for

A researcher who uses a paid cloud feature, or the same cloud-held thing on
more than one computer. Everyone else never sees more than one row in
Settings.

## Goals

1. Signing in is optional for good. Nothing that works without it stops
   working without it.
2. One sign-in flow for the desktop app, the extension and the CLI, built
   from what the app and the server already have.
3. Signing in keeps whatever the install already has in the cloud.
4. Signing out and deleting the account are each one action, and complete.

## Non-goals

- Email and password, or links sent by email.
- Hosted agents or a model relay, the reasons the 0.40 account existed.
- Usage tied to a person. Usage stays keyed by the install id
  (`supabase/functions/log-usage-v2/usageOwner.ts`), signed in or not.
- Keys, conversations or project files in the cloud.
- Importing anything from a 0.40 account.

## How it looks to the researcher

1. **Settings** has one row, "TeXRA account: not signed in", with Sign in. It
   is never shown at first run and nothing in the app points at it.
2. They press it. The browser opens a page with a short code already filled
   in; they choose GitHub or Google and approve. The row now shows their
   name.
3. **In a terminal over SSH**, `texra auth texra login` prints the same code
   and the address to open on any device.
4. The Slack connection they made before signing in keeps working. Nothing
   was reconnected.
5. **On a second computer** they sign in the same way. The account page lists
   both computers; either can be removed from the other.
6. **Delete account** removes the account and every cloud row it owns.
   Nothing on the computer changes.

## Refactor first

### F1. The sign-in machinery is already in the app, named for subscriptions

`packages/llm/src/oauth/` holds what a sign-in needs: the device
authorization poll (`deviceAuthorization.ts`, RFC 8628, exported from the
package's Node entry), and a coordinator that keeps each account's session
as a record of the secret store, with one lock around refresh, sign-in,
switching and sign-out (`SubscriptionOAuthCoordinator.ts`). Provider
differences are a policy the coordinator takes.

A TeXRA session is one more policy, not a second coordinator and not a second
token store. It is not a model credential, though, so what is
subscription-specific in the coordinator's name and in its callers' types is
sorted out in the same PR: either the coordinator takes a neutral name, or
the account's policy is shown to fit as it is. The PR decides by reading the
callers; this note does not.

### F2. The server's device sign-in exists and nothing calls it

`supabase/functions/auth-device/index.ts` implements the server half: a
device code, a browser page that signs in and approves, and a poll that
returns a session whose tokens refresh the standard way. Nothing on `main`
calls it. The account's client is the first caller; no new function is
needed for signing in.

### F3. `texra auth` is the one home for sign-in verbs

`packages/cli/src/commands/auth.ts` lists one group per subscription and
says in a comment that there is no TeXRA account. The account is one more
group there. `texra login` and `texra logout` do not return.

## Requirements

### R1. Optional

- No code path asks whether the person is signed in except a feature that is
  itself the paid or cross-computer thing. The harness never reads the
  account; it is the app's.
- No first-run step, banner, badge or reminder.

### R2. One flow

- Device authorization in all three hosts: the desktop app and the extension
  open the verification address with the code filled in, the CLI prints
  both. No loopback server and no custom URL scheme.
- Sign-in methods are GitHub and Google. The sign-up checks stay where they
  are (`supabase/functions/before-user-created/index.ts`).

### R3. The session is a secret like the others

- One record in the credential folder, read by every TeXRA app on the
  machine, kept and refreshed by F1's coordinator.
- A session the server ended reads as signed out, with a `warn`, and the row
  says so. Nothing retries a sign-in by itself.

### R4. Signing in keeps what the install has

The relay gives an install an anonymous cloud user when the person connects
Slack. Signing in must not orphan it.

- One server function, called with both tokens after the sign-in, moves the
  install's rows to the account and deletes the anonymous user. It is the
  same call whether the account is new or already has computers, which is
  why this does not use Supabase's identity linking: linking covers only the
  first case and, for an OAuth identity, needs a setting Supabase marks beta.
- An install with no anonymous user skips the call.

### R5. Leaving

- **Sign out** deletes the session record and tells the server to end it. A
  cloud feature the install was using says it is disconnected.
- **Remove a computer** ends that computer's session from another one.
- **Delete account** deletes the user, and the database deletes its rows with
  it. It asks once, naming what is deleted.

## What stays as it is

- **Usage logging**, keyed by install id, with no account on it.
- **Subscriptions.** ChatGPT and Grok sign-ins are model credentials and are
  not the TeXRA account, wherever F1 puts their shared code.
- **Offline.** The app starts, runs and reads its history with no network and
  no account.

## Other notes

- **[Attention, wakes, memory and Slack](./2026-12-19-attention-wakes-memory-and-slack.md).**
  Its relay ships without an account, on an anonymous user. This note's R4 is
  the one place the two meet.
- **The released 0.40 client** still signs in through
  `supabase/functions/auth-bridge/index.ts` and logs usage through
  `supabase/functions/log-usage/index.ts`. Neither is touched here; they
  retire with 0.40.

## Order

Nothing, until "When to build it" holds. Then:

1. F1 with R2 and R3: sign in, the row, the CLI group.
2. R4, if the relay is in use.
3. R5.
4. The feature that needed it.

## Owner questions

1. **Build now, or wait?** Recommended: wait for the first paid cloud
   feature. The relay does not need it, and an account with nothing behind it
   is a sign-up form the person has no reason to fill in.
2. **The same users as 0.40, or a fresh start?** Recommended: fresh, in
   whichever Supabase project the relay lives in. 1.0 imports nothing else
   from 0.40, and the old project's tables and policies were written for
   hosted agents. This depends on the relay's own open question, whether it
   gets a project of its own.
3. **GitHub and Google only?** Recommended: yes. The sign-up abuse the hook
   was written against came through throwaway mailboxes.
4. **May usage ever be tied to the account?** Recommended: no, and say so in
   the privacy page, so the question is closed before the account exists.

## Verified

- Read at the baseline: the files named above, the 1.0 changelog entry on
  the account's removal, and
  `docs/supabase/telemetry-anonymous-install-id.md`.
- Supabase's guides on anonymous sign-ins and on converting an anonymous
  user, read 2026-12-19 from the `supabase/supabase` repository
  (`apps/docs/content/guides/auth/`): an anonymous user can be made
  permanent by linking an identity; linking an OAuth identity needs manual
  linking turned on; when the person already has an account, the guide's
  answer is to sign in to it and copy the data across.
- Not checked: whether a TeXRA session fits the coordinator's policy type as
  written (F1); the browser page of `auth-device` on a phone; how the
  extension stores a secret the other apps read; anything about payments.
