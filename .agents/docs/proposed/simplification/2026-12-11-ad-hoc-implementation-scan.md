# Ad-hoc / messy-implementation scan 2026-12-11: two vestigial generics folded; the class stays near-exhausted

Date: 2026-12-11
Status: proposed — the record of a scheduled audit. The two findings below
landed in the PR that adds this note; the verified negatives are recorded so
later runs skip the exhausted ground.

Origin: the scheduled audit for the largest ad hoc or messy areas (duplicate
logic, inconsistent patterns, overly complex functions, repeated workarounds),
run on `main` at `cb292f5`. The 2026-11-25, 2026-12-03, 2026-12-04 and
2026-12-05 runs of this same audit each came back near-exhausted, with the
`check:fact-spread` and api-report gates holding two classes shrink-only and
the daily cadence landing the large themes as they appear. This run confirmed
that standing conclusion and found one genuine surviving theme, taken here.

The theme: **a declared generic type parameter that no caller ever
instantiates** — speculative generality written into a public or
widely-referenced type, where every reference is the bare name, so the
parameter buys nothing. Two instances, in different packages.

## Landed in the PR that adds this note

### A slash form's `onDone` only gives up the slot

`SlashFormProps<T = unknown>`
(`packages/cli/src/chat/tui/commands/slashRegistry.ts`) declared a generic
`T` that no site ever instantiated with a concrete type — all 15+ references
were the bare `SlashFormProps` (`T = unknown`) — and an
`onDone: (result: T | undefined) => void` whose argument the mounting
infrastructure always discarded: every form is wired `onDone={close}`
(`slashForms.tsx:197`), where the slot's `render: (close, availableRows)`
hands over a no-argument closer, and `formSlot.ts` already types that `onDone`
as `() => void`. A form commits its selection through its own effect
(`bindSelection` in `formSelection.ts` runs the action and the busy frame);
the callback only closes the one foreground form slot.

So both the generic and the result were overexposure. Dropped: `onDone` is
now the `() => void` the slot already treated it as, and the twelve adapter
call sites (eight in `registerBuiltins.tsx`, four in
`modelAccessContribution.tsx`, across ten adapter components) and the four
`bindSelection` call sites pass no argument. The selection `value`
stays where it is read — the bound action and the busy title. One commit.

### A tool-availability check runs under the one probe context

`ToolAvailabilityChecks<R = ToolProbeServices>`
(`packages/harness/src/tools/toolProbes.ts`) carried `R` for the requirements
channel of its `check` Effect, but no caller ever supplied it: every
reference is the bare `ToolAvailabilityChecks`, and the two
`availability?: ToolAvailabilityChecks` fields on the plugin surface
(`plugins.ts:83`, `:139`) and the availability layer's own
`availability: ToolAvailabilityChecks` (`toolAvailability.ts:110`) already pin
`R` to the default — a `check` whose Effect required anything beyond
`ToolProbeServices` would not have type-checked against them. The parameter is
speculative generality. Dropped; `ToolProbeServices` is named directly in
`check`'s requirements channel, and the API report and reference were
regenerated (`npm run docgen`). One commit.

## Verified negatives (with the evidence, so the classes are not re-mined)

### Generics genuinely instantiated — not candidates

Every other declared generic type parameter in `packages/*/src` that was
checked is instantiated with a concrete argument somewhere, so it is doing
work:

- `RequestCardProps<P>` (`cli/ConfirmCard.tsx`) — eight concrete payload
  instantiations.
- `StateKey<A>`, `SettingRow<A>`, `TexraSettingRow<A>` (harness
  `stateSettings.ts`, texra `settingSurfaces.ts`) — dozens of concrete
  `<boolean>`, `<string>`, `<number>`, schema-type instantiations.
- `HostEffect<A>` (`settingsHostBindings.ts`) — `<SubscriptionAccount>`.
- `PresentationEventHandlers<Result>`
  (`runtimePresentationEvents.ts`) — `<Notice>`, `<HostPresentation>`.
- `ConfigInspection<T>` (`settings.ts`) — forwarded from `inspect<T>`, called
  `inspect<boolean>` at `subscriptionAccess.ts`.
- `SettingsViewInboundHandlerRegistry<R>` (`settingsHostBindings.ts`) —
  `<ProcessServices | StorageFs>` at `settingsViewBody.ts`.
- `ScrollableDisplayLine<K extends string>` (`scrollBounds.ts`) — `<'text'>`
  and a concrete union.
- `ScopedFork<R>` (`processRuntime.ts`) — several concrete channels.
- `RunOpening<E>`, `ProcessPluginLayer<ROut>`, `DailyUpdateCheckOptions<R>` —
  pass-through generics forwarded from enclosing generic functions (references
  are `Foo<typeVar>`, not bare), so not instances of this theme.
- `InteractionStatus<S>` (llm `googleInteractionsWire.ts`) — a private
  type-level distributive-conditional utility used in `satisfies` checks, not
  an option or props shape; the parameter is functional.

### A callback whose sole provider discards its argument — no further instance

Beyond the `SlashFormProps.onDone` case above, the sweep found none. Checked
and rejected: `RequestCardProps.onDecide` (the decision is consumed),
`ProviderApiKeyForm.onDone` (its provider uses both `provider` and
`modelNotice`), and the `ActiveSlashForm.render` / `takeActiveForm` slot infra
(already `() => void`).

### The other ad-hoc classes stay near-exhausted

No new duplicate-logic theme, hand-rolled standard-library / Node / Effect /
SQLite implementation, silent-degradation site (`catch {}`,
`catchDecoding` over persisted data, event-dropping `default: return`) or
inconsistent-pattern cluster survived that the 2026-12-05 scan's evidence and
the daily consolidation, data-shapes, responsibility, layer and code-debt
runs do not already cover. The code-debt class was swept clean on 2026-12-09
(#15434), with everything else checked and kept in
[`2026-12-09-code-debt-left-open.md`](2026-12-09-code-debt-left-open.md).

## Still open (carried forward)

Unchanged and each needing a product, security or owner decision rather than a
behavior-preserving refactor:

- The string-sort order decision in
  [`2026-12-04-audit-near-exhausted-and-string-order-decision.md`](2026-12-04-audit-near-exhausted-and-string-order-decision.md).
- The responsibility-, layer-, data-shapes- and consolidation-audit open
  items listed in the 2026-12-10 notes (three child-process runners, the
  `/models` catalog projection shared between the terminal and the GUI, the
  copy decisions worded per host, and the held-back data-shape derivations).

## Standing conclusion

The scanned debt classes remain near-exhausted. This run's two findings are a
single clean theme — a generic type parameter no caller instantiates — folded
across the CLI and the harness; no larger behavior-preserving consolidation
survived verification, and the remaining open items are decision-gated.
