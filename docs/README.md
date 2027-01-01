# Documentation map

`docs/.vitepress/publicDocs.js` decides what the website publishes. Keeping a
page off the website does not make it private: this repository is public.

| Path                       | What it holds                                                                             | On texra.ai |
| -------------------------- | ----------------------------------------------------------------------------------------- | :---------: |
| `index.md`, `worldline.md` | The product page and the SDK page                                                         |     Yes     |
| `work-using-texra.md`      | Papers and projects made with TeXRA                                                       |     Yes     |
| `providers.md`             | Model providers and their terms                                                           |     Yes     |
| `guide/`                   | The user guide                                                                            |     Yes     |
| `api/`                     | The SDK guide. `harness/` and `llm/` are generated from the packages' TSDoc at build time |     Yes     |
| `public/`                  | Images and other static files                                                             |     Yes     |

The build also generates `changelog.md`, `changelog-0.x.md` and `terms.md` from
the files at the repository root (`sync-content`). Design notes and proposals
are in `.agents/docs/`, and rules for working on the code in the `AGENTS.md` files.

## How we describe TeXRA

- The line is **"Open a direction. Grow a civilization."** In the apps it is
  `TEXRA_TAGLINE` (`packages/texra/src/ui/copy/onboarding.ts`). A direction grows
  as a civilization does: people explore, argue, build, keep records and repair.
  So describe work on a whole direction, not on one conjecture. The reader
  chooses the direction and the agents build: never write that the AI opened a
  field. Where the line stands alone, as in a page title or a store listing, say
  "research direction" in plain words instead.
- The name is **"Tex, the craft. Ra, the sun."**: Greek _technē_, and the Egyptian
  sun god who crossed each night by boat with a crew. The reader is Ra and the
  agents are the crew: never call the AI a god or promise an answer by morning.
  The story is in `guide/index.md`, and the home page only links to it: that page
  says what the app does. Do not expand "RA" as an abbreviation.
- The reason to use it is **the subscriptions you already pay for, working together**.
  Say "your ChatGPT plan" and "your Grok plan", not "many models": people have
  subscriptions.
- Be exact about who signs in where. ChatGPT and Grok sign in to TeXRA. Kimi Code
  and GLM plans use a key. Codex, Claude Code and Antigravity run as their own
  programs with their own sign-in: never write that TeXRA signs in to Claude.
- Scale comes second: up to 1,000 agents from one script
  (`AGENT_CALL_LIMIT`), on those plans. Do not quote anyone else's number.
- These are common now, so never lead with them: AI proofs that may be wrong,
  checking in Lean, line counts. Mention one where it serves a task.
- Pictures show plans at work: name GPT, Grok and Claude Code in the agents'
  labels (`packages/desktop/design-harness/scenes/site.ts`).
