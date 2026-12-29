# Fictional training logs over Streamable HTTP

This isolated Cloudflare Worker runs locally with a real OAuth code exchange and a standard MCP client. No Tracker bindings, accounts, external calls, domain, public registration or deployment are required. The checked-in configuration deliberately lacks both stores and uses reserved .invalid hosts. Do not point this Worker at live data.

## Reproduce with Node 22

From this directory run `npm ci --ignore-scripts` and `npm test`. Root CI runs separately. The test bundles the Worker, starts ephemeral Miniflare KV and D1, applies schema.sql, denies outbound fetches from the pilot, and binds a test-only operator Worker over private RPC. Credentials exist only in the disposable runtime and test process. No operator HTTP endpoint exists.

The test uses the following sequence.

1. A trusted operator pre-registers a public client with `PilotOperator.register()`. Only the exact HTTPS callback in worker.mjs is accepted. The client discovers the protected resource from a 401 challenge and the issuer from RFC 9728 metadata. The issuer publishes RFC 8414 metadata.
2. The client starts authorization with state, resource `https://pilot.invalid/mcp`, scope `training.logs:read` and an S256 PKCE challenge. The operator verifies the client and challenge through an authenticated private channel, chooses fictional A or B and calls `issue(clientId, tenant, challenge)`. Keep the returned grant ID for revocation. Give the one-use invitation only to the verified pilot participant via a secure channel. Never request the verifier. The test performs both sides in memory.
3. The participant approves on the issuer page within five minutes. The form POST requires the issuer Origin. D1 atomically consumes the invitation digest for that client and challenge. The code returns to the registered callback. A server-side client exchanges it with its verifier, keeping access and refresh tokens out of Tracker and its browser storage.
4. Send bearer-authenticated MCP POSTs with JSON and event-stream in Accept. The stateless server returns JSON and declines standalone GET streams. The SDK test negotiates the transport, lists tools and calls `list_training_dogs`. Direct requests also exercise protocol 2025-11-25 and `read_training_logs` with `{"dog":"dog-1","from":"2026-12-01","through":"2026-12-31","limit":20}`. Dates are inclusive within this fictional month. The maximum limit is 50. A has skill counts 2, 4 and 3. B has 9 under the same alias.
5. Call `revoke(id)` over the operator binding. A primary D1 conditional update checks grant, subject, client, expiry and remaining budget on every authenticated request, including requests with refreshed tokens. Revocation blocks subsequent reads even if provider KV still accepts a refresh. In-flight responses cannot be recalled. Access tokens last up to five minutes. The grant ends at 100 requests or 15 minutes from issue, whichever comes first. Every request counts, including initialization and failed tool calls.

The pilot keeps request counts, last-use and revocation times on the grant row. Expired rows are pruned on the next issue. There is no application request logger. Provider error logging is disabled. Never record request bodies, callback queries, invitations, headers or tokens. Before hosting, review platform logs and retention, schedule storage cleanup and set perimeter rate limits for unauthenticated traffic.

## Gates for a hosted fictional trial

Confirm the client supports a pre-registered public client ID, exact HTTPS redirect, resource indicators, PKCE S256, interactive consent and server-side bearer storage. Browser-origin cross-site requests are denied. Confirm the challenge can be verified by the operator. Nova's client has not been verified. If any requirement is missing, review an adapter separately. Keep the manual export available.

After independent review and explicit authorization, select a dedicated HTTPS issuer and callback, provision isolated OAUTH_KV and PILOT_GRANTS stores, apply schema.sql only there, and restrict the named service binding to a separately authenticated operator service. Test across regions for KV propagation and grant revocation. Check client logs for redaction. No provisioned operator console, persistent audit service, live endpoint or client integration ships here.

## Future instructor consent

Tracker's worker/src/index.ts requireAuth checks the opaque session against D1 sessions and expiry to derive instructor_id. The browser uses this credential in src/lib/api.ts. It has broader authority than an agent needs. The existing /api/data response can include other instructors' overlays.

- Add a first-party consent screen. Pass an opaque, short-lived, single-use authorization transaction to Tracker. Bind client, callback, resource, PKCE, state and browser session server-side. Require explicit approval with the current Tracker session, verify Origin and CSRF protection and derive the instructor using requireAuth. Show client identity, dog aliases, dates, fields, expiry and revocation controls.
- Complete the code flow through a private service binding. Replace pilot invitations with that verified consent. Keep separate issuer keys and storage. Require exact audience, client and scope throughout. Define reauthentication and account removal policies. Revoke provider refresh grants as well as the primary authorization row.
- Build an instructor-scoped query in the Tracker Worker behind a narrowly typed private binding. Recheck ownership, active consent, authorship and sharing rules on each read. Exclude overlays, private notes, deleted rows and other authors. Project allowed fields before crossing the binding. Never hand an agent a Tracker credential or whole account. Test cross-account collisions, stale grants, clock boundaries and concurrent revocation with synthetic fixtures before any real pilot.

See the [MCP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [authorization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), Cloudflare [authorization server](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/authorization-server.md), [resource server](https://github.com/cloudflare/workers-oauth-provider/blob/main/docs/resource-servers.md) and [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/).
