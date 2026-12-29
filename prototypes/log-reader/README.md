# Training log reader • fictional pilot

This private, local MCP server uses only the invented records in `reader.mjs`. Any compatible stdio client can try it. It has no web listener, Tracker session, external account, database, upload or live authorization. Starting the demo always creates the same fictional instructor A with a new 15-minute grant. The simulated identity and grant test policy logic only. Never put real credentials or logs here.

## Reproduce the first pilot

Use Node 22.12 or newer. From this directory run the following.

```sh
npm ci --ignore-scripts
npm test
```

The tests exercise a real MCP client over stdio and a second client with an in-memory transport. To try a separate local client, configure its stdio launcher with command `node` and the absolute path to `server.mjs` as its only argument. No environment variables or sign-in are required. Protocol traffic goes to stdout. A small audit trace goes to stderr. Do not publish a URL or tunnel the process.

1. Check that the client discovers only `list_training_dogs` and `read_training_logs`. List with `{}`. Expect one per-connection alias, `dog-1`.
2. Call `read_training_logs` with the following input.

```json
{"dog":"dog-1","from":"2026-12-01","through":"2026-12-31","limit":20}
```

3. Expect three sessions on December 3, 17 and 28. Counts are 2, 4 and 3. These count skills worked on, not mastery. Session dates are inclusive calendar days. The UTC `asOf` is query time. Results include phase and a truncation flag. Limit defaults to 20 with a maximum of 50. Shorten the date range if truncated. No total should be inferred from a truncated response.
4. Try `dog-2`, an extra owner argument or a date outside December. Each must fail. Check that instructor B’s count of 9, private notes and red flags are absent. The test harness also checks revoked and expired grants, including a connection kept open through revocation. Stopping the child process ends the demo.
5. Nova can record the client, transport support, tool discovery, expected counts and denial results. For a client without local stdio, stop at the supported setup boundary. An owner-selected fictional JSON download can test file import separately. Confirm the actual input path, retention controls and how the user disconnects before writing instructions for a real instructor.

## What a hosted version would require

The existing Tracker client keeps a browser token and session in local storage. The Worker checks a bearer session against D1 on each authenticated request and derives its instructor from that row. Sessions currently expire after 30 days or end at logout. The existing data response contains a full instructor document plus other instructors’ sharing overlays. Neither that route nor the browser session belongs in the agent interface. See [client auth](../../src/lib/auth.ts), [request handling](../../src/lib/api.ts), [Worker authorization and reads](../../worker/src/index.ts) and [session lifetime](../../worker/src/auth.ts).

A separate production proposal needs the following controls before any live connection.

- Use a hosted, authenticated MCP resource and a reviewed authorization service following [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization). Support resource discovery, authorization code with PKCE and audience-bound tokens. Keep connector credentials in a confidential server-side client. Never paste a Tracker token into a client, model, URL, export or browser storage for the connector.
- Let the signed-in instructor approve a named client, selected dogs, dates, expiration and only `training.logs:read`. At each tool call verify the token issuer, audience, subject, scope, lifetime and client binding with established libraries. Look up the live grant by server-held identity, check revocation and narrow the request to its permitted range. Derive the instructor from that binding. Reject all caller-supplied account selectors. Disconnect must invalidate continuing sessions and refresh access. Previously delivered data cannot be recalled.
- Read only the bound instructor’s own explicitly attributed and shareable records through a server-side projection. Exclude private or red-flagged logs, incoming overlays, free text, photos, locations, names and raw identifiers. Use per-grant aliases. Return source freshness separately from query time. Enforce range, page, response-size and rate limits. Errors must reveal no other account or dog.
- Record a restricted audit event for every decision, including rejected transport inputs. Use UTC time, opaque grant and client references, tool, decision, count and correlation ID. Avoid bodies, tokens, names and notes. Define retention and instructor-visible access history. This prototype logs only policy decisions in the local process. SDK input failures may precede that layer.
- Require independent review of identity binding, cross-account tests with colliding IDs, revocation during use, resource limits and client privacy. Obtain release approval and the instructor’s own explicit grant before a real pilot. A successful fictional demo grants no access.

The prototype is outside the app and Worker builds. Run its own tests separately from the root checks. No production routes, migrations or deployment workflows are included.
