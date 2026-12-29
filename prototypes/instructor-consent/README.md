# Instructor consent and scoped reads

This review candidate has no HTTP entrypoint, route, Wrangler project, workflow or active migration. It runs only against a disposable local copy of the Tracker schema. Never apply candidate.sql through the current deploy workflow. The fictional HTTP pilot has its own separate data and schema.

## Verify locally

From the repository root with Node 22 and the locked Worker dependencies installed, run

```sh
node --experimental-strip-types --test prototypes/instructor-consent/consent.test.mjs
node prototypes/instructor-consent/panel.browser.mjs
```

The second check needs Playwright with WebKit installed. PLAYWRIGHT_MODULE can point to the installed package. It exercises the owner panel with fake actions and a touch viewport. The D1 tests independently use real session, instructor and document tables with synthetic rows. Neither check signs into Tracker.

## Trust boundaries for the staged integration

1. A private authorization service must parse a validated OAuth code request, reject duplicate parameters and match one configured registration. Configure origin, client, resource, callback and issuer on the server. No defaults are supplied. Use the provider's authorization transaction support to keep state, challenge and client metadata server-side, bound to a one-use browser transaction. Require S256 and verify the actual verifier at token exchange. The candidate binds the challenge and state by digest and checks both on approval and private redemption. It does not implement the token endpoint.
2. A first-party Tracker handler must accept only authenticated POST requests from the configured Origin with JSON and X-Tracker-Consent header value 1. Never enable wildcard CORS. Require the existing Bearer session, no-store responses, anti-framing headers and a short-lived transaction bound to this same browser. No session in URLs, agent props, audit rows or logs. The service derives ownership from sessions joined to instructors. It never accepts an instructor selector from the owner form.
3. Pass the chosen dog ID, inclusive date range and field names to preview. Use the returned server values with showConsent. Resolve dogLabel against the signed-in owner's dogs. Bind actions.approve to the same saved authorization request and preview ID. Cancel never grants access. Pending approval and redemption expire after five minutes. Only the approving session can approve. The instructor can review and revoke from any valid session for that account. History shows up to 100 grants with outstanding grants first, including read times. The cap is 50 unexpired unrevoked approvals per instructor.
4. Only a private service binding may redeem once. Keep its subject and random grant handle internal to the OAuth provider. Use an opaque token with encrypted grant props. The resource service must validate the bearer, expiry, audience and exact scope before deriving claims and calling read through a private binding. Never expose read or redeem as public handlers or accept claims from tool arguments. Do not pass the Tracker session to the resource server. Revocation must also retire provider refresh grants in the integration.
5. The read transaction conditionally records an authorized read and projects at most 50 rows plus a truncation flag. A grant permits one dog, up to 31 days and 100 reads in 15 minutes. Session date is required. Phase and unique skill count are optional. The SQL reads only the owner's persisted document, excludes overlays, foreign authors, unmarked and flagged records, and returns no raw document. Saving any document change or ending the originating session invalidates the grant. An already committed read cannot be recalled. Account removal purges history.

Before staging, review the trigger migration, rollback, session row identity under database maintenance, retention and cleanup of pending and historic rows, throttling, redaction, large-document performance and fail-closed errors. Exercise the combined authenticated UI, authorization provider, private binding and resource server on synthetic data before enabling any real instructor.

## Fictional hosting decision

synthetic-hosting.plan.json is a disabled planning inventory. It cannot configure Wrangler. Only the existing fictional pilot is in scope for that trial. Once Nova confirms a supported client, verify the exact HTTPS redirect, public client registration mechanism, operator challenge verification, S256 and secure server-side token storage. Choose a dedicated HTTPS issuer origin with no path and set resource to that exact origin plus /mcp. Pin the exact callback including path and trailing slash. Replace the pilot's reserved constants and consent text together in a separate review. Register the client privately and bind only isolated KV, isolated pilot D1 and a trusted operator service. Never attach Tracker storage. No hostname, callback, funding or provisioning is assumed.
