# Subscription sign-in presenters: open items

Date: 2026-11-24
Status: proposed
Origin: the 2026-11-24 run that made the device-code fallback line the
sign-in flow's decision (`presentDeviceCode` takes a `reason`,
`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`).
This note keeps what that run left open; the rest of its text is in git
history.

## Open

1. **The device-code dialog is rendered by each GUI host.** The extension
   (`presentDeviceCode` in
   `packages/extension/src/frontend/auth/subscriptionSignIn.ts`) and the
   desktop (`presentSubscriptionDeviceCode`,
   `packages/desktop/src/main/desktopSignInPresenters.ts`) share one
   shape: copy the code, build the steps, show one dialog with an "open
   verification page" button. They differ only in the dialog primitive (an
   ask that returns a label against a choice that returns the chosen
   value). A shared presenter needs a common one-button GUI dialog the two
   hosts do not have today; the CLI's is a progress write, a third render
   model that does not fit. Collapsing the two GUI copies is worth doing
   only with a shared GUI dialog helper, and whether that helper should
   exist is the owner's call. What repeats is dialog scaffolding, not a
   decided fact.

## Checked and left

- **"A failed presentation never aborts the sign-in" has no stated
  owner**: the port's types enforce it. `presentDeviceCode`'s channel has
  no error, so a presentation failure cannot abort; `presentSignInUrl`
  fails only with a cancel (the user backing out) or a host failure (the
  flow falls back to a device code). Both hosts satisfy the empty channel,
  and no drift remains.
