# Tanzer Training Tracker

**Live: [tanzer.systems/trainingtracker](https://tanzer.systems/trainingtracker)**

A dog-training documentation app: organize dogs into folders, open a dog
profile, log training reports, and track progress toward graduation.

Design doc: https://app.notion.com/p/Abby-s-Dog-Notes-Project-3933c519147b81c1b582c85c92ec3baa?source=copy_link

This is the web proof-of-concept. The frontend talks to a Cloudflare Worker
API backed by D1 and R2 (see `worker/`). The final product is planned as an
offline-first on-device phone app; this POC exists to validate the workflow,
data model, and UI first.

## Features

- Nested folder navigation for organizing dogs
- Dog profiles with photo, current phase, and graduation progress bar
- Training reports: phase, red flag, location, notes, picture
- Red-flagged report filter view across all dogs
- Per-phase checklists and milestones that drive graduation progress

## Development

```sh
npm install
npm run dev
```

Other scripts:

```sh
npm run build    # typecheck + production build to dist/
npm run lint      # oxlint
npm run preview   # preview a production build locally
```

## Deployment

Pushing to `main` builds the frontend and deploys it as a Cloudflare Worker
(static assets) via `.github/workflows/deploy-frontend.yml`, served at
https://tanzer.systems/trainingtracker via a Worker route on the
`tanzer.systems` zone. The backend API worker deploys separately via
`.github/workflows/deploy-worker.yml`. Both require a `CLOUDFLARE_API_TOKEN`
repository secret; the frontend deploy additionally needs that token to have
permission to edit Worker routes on the `tanzer.systems` zone.

### User feedback and bug reports

Signed-in users can open a form under the header or on the recovery screens.
POST /api/feedback stores a separate D1 row, limited to ten reports per account
per hour. A matching receipt confirms storage only. Unconfirmed drafts and
their retry IDs stay in memory while the form is mounted. Closing the page
discards them. Training records and offline sync use their original paths.

Use the existing Cloudflare account only after confirming an approved sender,
both verified destinations and included quota. Set repository Actions secrets
FEEDBACK_FROM, FEEDBACK_OWNER and FEEDBACK_REVIEWER for the sender and the two
approved inboxes respectively. The deployment runner adds a restricted email
binding to its ephemeral configuration. Never commit the rendered file.
Without configuration, reports remain queued. No new Gmail access is needed.

Each email contains only the report type and ID. Authorized D1 operators can
look up the matching feedback row by ID. Never paste reports in public issues.
The Worker tries each recipient separately and retries one due report per
recipient every 15 minutes. The owner_receipt and reviewer_receipt fields
record provider acceptance. A lost acknowledgement can cause a duplicate.
Reconcile by report ID and verify actual inbox delivery before relying on alerts.

Run npm test, then node --test tests/feedback.worker.cjs after npm ci in both
the root and worker directories. The latter checks local D1 without an email
binding. Run node tests/feedback.browser.mjs with Playwright WebKit installed
(PLAYWRIGHT_MODULE can point to the Playwright package).

### Downloading your own training logs

1. Open **Settings → Export training logs** while online. Choose one dog or all eligible dogs and both dates. Both dates count, using session days rather than upload times.
2. Review the JSON preview. It contains dog aliases, dates, phases, counts of skills and milestones worked on, and distraction ratings. Aliases are specific to this file. Written notes are off by default. If you include notes, read them for names and other private details.
3. Tap **Download JSON** and find `training-logs.json` in Downloads. Only give that file to a recipient you choose. You cannot recall a copy after sharing it.

The export uses server-saved logs authored by the signed-in instructor with explicit shared visibility. It excludes red flags, private logs, incomplete legacy records without attribution or session dates, other instructors’ shared views, drafts, photos, locations and account identifiers. It sends nothing to an external service. Changed records must be reviewed again. A downloaded file is a snapshot and does not grant ongoing access.

For a local mobile check, run `node tests/logExport.browser.mjs` with Playwright WebKit and Chrome. Set `PLAYWRIGHT_MODULE` and `CHROMIUM_EXECUTABLE` if needed. This test uses intercepted fictional accounts.
