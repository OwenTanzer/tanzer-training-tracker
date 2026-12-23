# Contributing to Tanzer Training Tracker

## Start here, even if you don’t write code

- Pick one task. Describe what you tapped, what happened and what you expected.
  For an idea, give an example of how you’d use it.
- Use **User Feedback & Bug Reports** in the signed-in app, or ask an agent to
  propose a change. Leave out names, photos, passcodes and real training notes.
- Ask for a local preview with made-up data. Try the task at phone width and
  describe how you’ll know it works. For example, “If sending fails, I can
  still see my message and retry without filing it twice.”
- Review the pull request (PR), a proposed change you can comment on before
  it goes live. Say what worked and what still needs attention.

You can contribute without handling service credentials, real records or
deployment. An agent can run the preview and checks. The owner reviews the
change and authorizes release.

## Local preview for agents and contributors

Use Node 22 as in CI. Run these commands from the repository root in a fresh
checkout. The first terminal starts a local copy of the API and database.

```sh
npm ci
npm --prefix worker ci
npm --prefix worker run db:migrate:local
npm --prefix worker run dev -- --local --port 8787
```

In a second terminal (Bash or zsh), start the website.

```sh
VITE_API_BASE_URL=http://127.0.0.1:8787 npm run dev -- --strictPort
```

Open http://localhost:5173 in a fresh browser profile. That exact origin is
allowed by the local API. Create a fictional instructor with a throwaway
passcode. Keep the API local and email unconfigured. Stop both servers with
Ctrl+C when finished.

## Where to work

- React and Vite use `src/App.tsx`, `src/pages/` and `src/components/`.
  Check `src/data/store.ts` and `src/lib/sync.ts` for offline saves and recovery.
  `src/lib/api.ts` calls the API. Both sides use helpers in `shared/`.
- `worker/src/index.ts` handles authenticated requests and scheduled work.
  D1 stores records and R2 stores photos. Keep `worker/schema.sql` additive
  and safe to rerun against existing data.
- `src/components/Feedback.tsx` and `worker/src/feedback.ts` handle reports
  separately from training sync. Show success only when the returned ID
  matches. Retry unchanged input with the same ID. Different content under
  that ID conflicts. Unconfirmed text and retry IDs disappear on unmount.

## Checks and review

Keep one proposed change per branch off current `main`. Run the CI checks
from the root after installing both dependency sets.

```sh
npm test
npm run lint
VITE_API_BASE_URL=http://127.0.0.1:8787 npm run build
npm --prefix worker run typecheck
```

For feedback changes, run `node --test tests/feedback.worker.cjs` for local D1
and `node tests/feedback.browser.mjs` with Playwright WebKit installed.
`PLAYWRIGHT_MODULE` can point to the Playwright package. Check failed saves,
old API responses, retries and visible confirmation.

In the PR, describe the user-visible change, preview steps, results and gaps.
Use the protected merge path after approval and a passing, up-to-date
`verify` check. Recheck the reviewed commit after edits.

## Release and delivery checks

The two workflows under `.github/workflows/` have independent path filters
on pushes to `main`. A change only in `shared/` triggers neither automatically.

- `deploy-frontend.yml` builds the website with its API URL and publishes
  `spa-worker.ts` and assets at [the tracker](https://tanzer.systems/trainingtracker/).
  Verify the served asset and build revision against the release.
- `deploy-worker.yml` applies the D1 schema, runs `worker/configure-email.mjs`
  on the runner, then deploys the API. Check migration and deployment results
  separately. Either side may go live first.

Keep the approved sender and two verified reviewers in Actions secrets
`FEEDBACK_FROM`, `FEEDBACK_OWNER` and `FEEDBACK_REVIEWER`. Never commit the
rendered configuration. Email carries only report type and ID. Missing
configuration leaves reports queued. Each recipient retries independently
on the 15-minute schedule.

For an authorized live test, use an isolated synthetic instructor and one
clearly marked report. Replay only the same payload and ID. Verify one D1 row,
then match each provider receipt to the actual inbox Message-ID. A saved
report confirms persistence. A provider receipt confirms acceptance.
Check both inboxes before considering a resend.
