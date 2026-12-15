# Logic in the wrong layer: what the 2026-12-15 audit left open

Date: 2026-12-15
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`a066842`. It took items 3 and 4 of the
[2026-12-14 note](2026-12-14-layer-audit-left-open.md) first. Then it ran
two read-only sweeps: a rule or wording a host implements beside its
owner, and provider or product knowledge sitting in the wrong one of llm,
the harness and the app (with facts a renderer derives). Each candidate was
checked against `.agents/docs/refuted-candidates.json` and the earlier
notes.

The PR that adds this note lands seven findings, one commit each. Their
theme: the layer below already holds the answer as data, and a site above
it looked the answer up again, worded it again, or read it back out of a
sentence.

- **The coding-plan tip follows a saved key on every terminal path.** The
  tip was worded in the `/key` handler, so `/config` → API keys showed
  none. `ProviderApiKeyForm` (`packages/cli/src/chat/tui/forms/ProviderApiKeyForm.tsx`)
  now stores the key and says the tip itself; both mounts lose `onSave`.
- **A coding plan's missing key is worded once.**
  `ACCOUNT_OUTCOME.planNeedsKey` (`packages/texra/src/ui/copy/accountAuth.ts`)
  is read by `applyStateSettingUpdate` and by the terminal's `/login`,
  which adds only where it takes a key. The settings write named the
  provider by its international name whatever the region toggle said; it
  reads the regional name now.
- **A plan with no credential has no usage record.** `planUsageOf`
  (`packages/texra/src/controllers/modelAccess/subscriptionUsage/subscriptionUsage.ts`)
  answers none for it. The status-bar producer's filter, the settings
  row's check, the terminal summary's branch and `/login status`'s
  `keySet` guard go, and `PlanUsageUnknown` loses the case.
- **`texra run` takes the harness's unknown-program rejection.** The
  terminal looked the program up before `programLaunch` looked it up
  again, and worded a refusal over a different list.
  `programsNow` lost its last caller and is deleted.
- **Sign-in usage lines and hints list every subscription.**
  `SUBSCRIPTION_LOGIN_COMMANDS` (`packages/cli/src/runtime/models/subscriptionLogin.ts`)
  is built from `SUBSCRIPTION_AUTH_PROVIDERS`. The doctor's and
  `texra setup`'s hints named ChatGPT alone.
- **The sign-in copy key takes the link as data.** `CliSignInProgress`
  carries `copy`; the busy frame no longer finds the URL in the app's
  sentence with a pattern.
- **The harness tells the Codex CLI the app's name.** The quota read
  (`packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`) sent
  `TeXRA`; it sends the `ClientIdentity` the accounts sign in as.

## Open

1. **Only the model list checks the ChatGPT account's catalog.**
   `computeModelOptions` (`packages/harness/src/model/computeModelOptions.ts`)
   marks a model the signed-in account does not list as unserved.
   `decideRoute` (`packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`),
   which a resume and an in-run model switch bind through, never reads
   the catalog, so after an account switch a run can bind a ChatGPT route
   its backend rejects. Every other per-plan rule is a `PLAN_DECISIONS`
   case (`packages/llm/src/models/modelRoute.ts`). The fix is the account's
   served Codex ids in the route facts and the test in that case, which
   deletes the override in the model list. Decision first: should an
   unlisted model fall back to the API key, as llm's order would, or stay
   unserved, as the list says today?
2. **The harness speaks the Codex CLI's protocol.** `askCodex` and the
   `CodexRateLimits` schema sit in `planQuotas.ts`; how each plan states
   its quota is llm's `PLAN_QUOTA_SOURCES`
   (`packages/llm/src/providers/planUsage.ts`), which lists ChatGPT as
   `'reply'` only and already parses the same two windows. The reset time
   is read as seconds here and through `timestampMsField` there. Moving
   the read into llm as a named ChatGPT source wants the spawner in llm's
   requirements, so it is its own change.
3. **Compaction reads Responses evidence.** `compaction.ts`
   (`packages/harness/src/agent/runtime/run/compaction.ts`) keeps a
   message by `origin.protocol === 'openai-responses'` and by the
   evidence's `phase` and timing item, shapes
   `packages/llm/src/message.ts` defines and
   `packages/harness/src/shared/schemas/storedTurn.ts` says the store
   never interprets. It is the only reader, so nothing differs today. An
   llm export that answers which messages an edit must keep would hold the
   rule beside the shapes.
4. **"Responses takes no audio in a tool result" is written twice**:
   `resultContent` (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`)
   and the codec's own refusal
   (`packages/llm/src/api/openaiResponsesCodec.ts`). A per-protocol row
   beside `IMAGE_INPUT` (`packages/llm/src/protocol.ts`) would hold it.
   Left because the Anthropic codec carries no audio at all, so its row
   would state a fact nothing verifies.
5. **The extension names the secrets folder by hand**
   (`~/.texra/secrets`, `packages/extension/src/commands/api/apiKeyCommands.ts`)
   beside `secretsDirectory`
   (`packages/harness/src/platform/defaults/fileSecrets.ts`), and the
   terminal says where a key is stored in other words. Same path today.
6. **The device-code sign-in copies the link in the terminal and the code
   in the windows.** `deviceCodeDetail`
   (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
   puts the one-time code on the clipboard; the terminal's copy key takes
   the verification link, which is now an explicit value. Decision: which
   one.
7. Items 1, 2, 5 and 6 of the 2026-12-14 note stand, with the earlier
   items its item 7 lists. Item 6 there cannot be done as written: the
   pinned-model suite refuses a deprecated id, so adding the transcription
   model to `PINNED` fails until the model is replaced.

## Checked and left

- **The terminal's fallback notice** (item 5 of the 2026-12-14 note):
  only the terminal calls `chooseLaunchModel` with a notice to word, and
  its sentence adds the terminal's own status words and recovery. No
  second host reads it, so there is nothing to disagree with.
- **`texra init`'s `.gitignore` check** matches exact lines where the
  harness has a full matcher that is not exported; the cost is one
  redundant line.
