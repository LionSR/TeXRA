# Documentation map

`docs/.vitepress/publicDocs.js` decides what the website publishes. Keeping a
page off the website does not make it private: this repository is public.

| Path                       | What it holds                                                                                   | On texra.ai |
| -------------------------- | ----------------------------------------------------------------------------------------------- | :---------: |
| `index.md`, `worldline.md` | The product page and the SDK page                                                               |     Yes     |
| `work-using-texra.md`      | Papers and projects made with TeXRA                                                             |     Yes     |
| `providers.md`             | Model providers and their terms                                                                 |     Yes     |
| `guide/`                   | The user guide                                                                                  |     Yes     |
| `api/`                     | The SDK guide. `harness/` and `llm/` are copied in from the packages' `docs/api/` at build time |     Yes     |
| `public/`                  | Images and other static files                                                                   |     Yes     |
| `architecture/`            | How current subsystems fit together                                                             |     No      |
| `dev/`                     | Development and release procedures                                                              |     No      |
| `supabase/`                | Running the hosted services: the Slack relay and usage logging. See `supabase/README.md`        |     No      |

The build also generates `changelog.md`, `changelog-0.x.md` and `terms.md` from
the files at the repository root (`sync-content`). Design notes and proposals
are in `.agents/docs/`.

## How we describe TeXRA

- The line is **"Open a new research direction."** In the apps it is
  `TEXRA_TAGLINE` (`packages/texra/src/ui/copy/onboarding.ts`).
- Lead with what a researcher ends up with and how they can check it. Using
  many models, or agents that start agents, is common now: mention it where it
  serves a task, never as the headline.
- Prefer a published result to an adjective, and link it. Say what is not
  checked as plainly as what is.
