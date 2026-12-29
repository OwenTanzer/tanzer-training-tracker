# One fictional HTTPS connection

This candidate reuses the existing Worker and two read tools. The checked-in Wrangler configuration stays offline. No deployment job reads the generated files. Only fictional tenant A is offered by the operator command. The agent reads the connector and separately updates its fictional Space.

## Reproduce offline

With Node 22 run `npm --prefix worker ci` from the repository root. From prototypes/http-pilot run `npm ci --ignore-scripts`, `npm test` and `node --test hosted.browser.mjs`. For the last command install Playwright with WebKit or point PLAYWRIGHT_MODULE at an existing package. This test runs separately from CI.

The test builds with Wrangler twice using disposable identifiers and dry runs. It runs the actual output in local Miniflare with outbound Worker fetches blocked. WebKit intercepts all browser requests. The harness consumes the actual 303 Location header as the client callback because Playwright cannot fulfill a 303. It checks state, exchanges the code with S256 and runs the standard MCP SDK. The private binding is emulated locally. No remote proxy, TLS, DNS, remote KV consistency or Muse behavior is verified here.

## Before any public trial

Require independent CM-32 approval of the exact revision and explicit rollout authorization. Use a clean checkout and an already authorized, isolated Workers Free account with an existing workers.dev subdomain, free D1 and KV capacity, an unused rate limit namespace ID and no production workload sharing the quotas. Verify the plan, resource availability and names in the dashboard. Stop if the only option shares production capacity, requires billing or needs new credentials. Never reuse another store, service or namespace. The account and client prerequisites have not been verified.

Ask Nova to confirm the exact HTTPS redirect URI shown by the connector, including path and trailing slash. Use a dedicated query-free callback. Verify public client pre-registration with token endpoint authentication method none, authorization code with S256, resource indicators at authorization and exchange, the training.logs:read scope and interactive browser approval. Verify the issuer may be a workers.dev origin, the resource is exactly that origin plus /mcp, and server-side calls can omit Origin. The browser must permit a same-origin form POST. Confirm whether the UI requires DCR, a secret, a different origin or callback discovery before client registration. If so, stop and review that constraint separately. DCR, wildcard redirects, public admin endpoints and external browser CORS are disabled.

## Reviewed operator procedure

1. In the approved sandbox reserve the unused Worker name tt-fictional-oauth and create a fresh empty D1 database of that name and a dedicated KV namespace. Record the IDs privately. Do not create a Worker yet. Verify IDs against the intended account. Apply only prototypes/http-pilot/schema.sql to the new empty D1 via its dashboard console. No other schema belongs in this trial.
2. From prototypes/http-pilot set the following shell variables locally using verified non-secret metadata. The namespace variable is an unused numeric rate limit ID. Start when the participant is ready. Generating the configuration starts the 30-minute window. An existing .trial directory blocks regeneration.

```sh
export WRANGLER_SEND_METRICS=false
W=../../worker/node_modules/.bin/wrangler
node hosting.mjs "$SUBDOMAIN" "$CALLBACK" "$KV_ID" "$D1_UUID" "$LIMIT_NAMESPACE" "$ACCOUNT_ID"
"$W" deploy --dry-run --config .trial/worker.json
```

3. Inspect .trial/worker.json and the dry run. Confirm the exact issuer, callback, deadline, account, two isolated storage identifiers and rate limit. Reject any other binding, route, secret, logging or account. The operator config is local only. After the gates above, publish only the trial Worker using `"$W" deploy --config .trial/worker.json`. Verify TLS, the emitted /mcp URL and the dashboard deployment identity. An unauthenticated tools/list POST with JSON and Accept application/json, text/event-stream must return 401 with a resource_metadata challenge. Follow it to the canonical resource, then check /.well-known/oauth-authorization-server and the expected issuer, S256 and endpoints. Stop on unexpected registration or public tools.
4. Run `node operator.mjs register` once. This uses Wrangler's existing authenticated remote service binding to the named PilotOperator entrypoint. It may create a temporary remote development proxy. Verify isolated account and proxy support first. If unavailable, shut down. Never expose the binding as a public route. Supply the returned public client ID and canonical MCP URL to the verified synthetic client. Allow for KV propagation. No Tracker session, provider secret or API key is used.
5. The participant starts the connection. Verify the participant and displayed client hostname privately. Have them read only the public S256 challenge from the approval page. Never request a verifier or page URL. Within the first 15 minutes run `node operator.mjs issue "$CLIENT_ID" "$CHALLENGE"`. The private .trial/invitation.json file contains the grant ID and a one-use invitation. Keep the ID for revocation. Deliver only the invitation through an approved private path. Never paste it into a prompt, log or Space. Submit within five minutes. No credentials belong in screenshots.
6. List tools and request dog-1 for December 1 through 31, 2026. Expect only the three fictional sessions with skill counts 2, 4 and 3. Independently verify what the agent writes in the fictional Space. Do not import real records.

## Stop and verify

Run `node operator.mjs revoke "$GRANT_ID"`. Verify the same client's next read is denied, including after refresh. The resource checks primary D1 on each request. Each grant also expires after 15 minutes or 100 requests. The Worker applies a shared 60 requests per minute per-location limiter and a 16 KiB POST cap. The limiter is approximate and cannot cap global traffic or incoming invocation counts. Monitor usage during the trial and stop on abnormal traffic. At the configured deadline all canonical MCP and token requests return 410. Requests can still consume quota until the route is removed.

Immediately disable the trial workers.dev route and delete only the verified trial Worker in the sandbox dashboard, even on setup failure. Verify the canonical URL no longer serves discovery or MCP. Close the local proxy, remove the connector and invitation file, and delete only the dedicated stores after checking their IDs and dependencies. Verify removal and document non-sensitive status and times. Do not rely on expiry alone.
