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

Before release, confirm a private Owen/Chej Discord destination and existing
Worker quota. Configure FEEDBACK_WEBHOOK as an API Worker secret only.
Without it, alerts remain pending. The alert contains only the kind and ID.
Authorized D1 operators can look up a report by ID in the feedback table.
Do not copy report contents to public issues. A 15-minute cron retries one
due alert per run. Delivery is at least once, so if a provider response is
lost, reconcile repeated alerts by ID. Verify a synthetic message and match
its Discord ID to feedback.receipt before relying on delivery.

Run npm test, then node --test tests/feedback.worker.cjs after npm ci in both
the root and worker directories. The latter uses local D1 and intercepts
outbound requests. Run node tests/feedback.browser.mjs with Playwright WebKit
installed (PLAYWRIGHT_MODULE can point to the Playwright package).
