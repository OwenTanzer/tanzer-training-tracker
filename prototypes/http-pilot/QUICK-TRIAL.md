# Temporary fictional connector check

For independent review only. No script here opens a tunnel. The test does not need a Cloudflare account, a domain, a hosted Worker, a shared quota, credentials or an external client. No Tracker schema or account is present.

[Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) give a random temporary origin with no uptime guarantee, at most 200 in-flight requests and no SSE. [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) allows JSON POST responses and a 405 for standalone GET streams. Clients should still advertise both response types. This works only if the connector accepts JSON without requiring SSE. A random hostname cannot be reused across trials.

## Offline reproduction

Use Linux with rootless Podman, an existing trusted node:22-bookworm-slim image, Node 22 and the locked pilot dependencies. From prototypes/http-pilot run `npm ci --ignore-scripts`, then `bash check-loopback.sh`. The script mounts the six selected files, locked dependencies and Node public CA roots read-only, runs with network disabled and removes its temporary directory. The HTTP test connects only to the private loopback port. It simulates the public Host and [Cloudflare HTTPS header](https://developers.cloudflare.com/fundamentals/reference/http-request-headers/#x-forwarded-proto) without resolving the hostname. It exercises the real SDK, provider, approval cookie, code exchange, reads, revocation, denial and deadline. The existing fictional operator invitation never leaves the runtime.

## Decision before exposure

Require CM-32 on the exact revision and explicit permission for a temporary public metadata probe. Schedule the operator and participant together. The [Quick Tunnel URL lasts until its process stops](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). Keep both processes running. No origin continuity is guaranteed after interruption. Start the probe without a callback. Activation is a separate decision after inspecting the actual setup page. Confirm the connector can be removed afterwards. No DCR, API key, cross-origin browser calls, provider secrets or public admin endpoints. Do not use this path if the issuer must be stable, a client secret is required, the client needs SSE or the edge modifies the host, cookies, redirects or authorization headers.

Only use a dedicated disposable sandbox with no private services, home, credentials, host network, inherited proxy variables, published ports or writable host mounts. Restrict egress to the tunnel and required DNS. Use the approved cloudflared binary and verify its provenance. Do not enable debug logs, wildcard host routing, a user config or a metrics listener outside loopback. The tunnel terminates TLS at Cloudflare. Only fictional data may traverse it. No real participant credentials are entered.

## Proposed one-shot operator steps after approval

1. In a dedicated sandbox prepare the same stage and mounts as check-loopback.sh. Run the following in terminal one using a rootless Podman network named by TRIAL_NETWORK that has been independently verified to isolate host and private services. Never substitute host networking. The extra read-only binary mount is the only tunnel executable. Confirm no automatic host secret mounts.

```sh
podman run --rm -it --name fictional-once --timeout 1800 --pull=never \
  --network "${TRIAL_NETWORK:?isolated network required}" --http-proxy=false \
  --read-only --cap-drop=all --security-opt=no-new-privileges --log-driver=none \
  --entrypoint /usr/local/bin/node -e HOME=/tmp -w /pilot \
  -v "${stage:?}:/pilot:ro" -v "$PWD/node_modules:/pilot/node_modules:ro" \
  -v "$stage/roots.pem:/etc/ssl/certs/ca-certificates.crt:ro" \
  -v "$(command -v cloudflared):/cloudflared:ro" \
  docker.io/library/node:22-bookworm-slim loopback.mjs
```

2. Terminal one prints its dedicated port. In terminal two set PORT to exactly that number. The following is the public exposure step. Never target Wrangler dev, Miniflare's own socket or any existing service.

```sh
podman exec -it fictional-once /cloudflared tunnel --no-autoupdate \
  --metrics 127.0.0.1:0 --url "http://127.0.0.1:${PORT:?}"
```

3. Paste only the printed HTTPS origin without a trailing slash into terminal one. Until then the listener returns 503. The pinned origin is immutable. The bridge requires its exact Host and HTTPS forwarding, ignores forwarded host, forwards a header allowlist, and has no general-purpose upstream URL. Check /mcp returns 401 for an unauthenticated JSON-RPC tools/list POST, discovery returns the pinned issuer and exact /mcp resource, /authorize and /oauth/token reject requests with 403, and /register and /issue return 404. Before activation there is no Worker instance, client, storage or operator binding. Stop on mismatch.

   Give Nova only the temporary issuer origin and its paths /authorize, /oauth/token and /mcp (canonical resource), the training.logs:read scope and S256. Leave registration_url empty. Ask her to inspect setup without signing in and return only the exact callback URI and whether the hosted page accepts a public client ID with authentication method none or requires dynamic registration. Do not send an authorization URL, state, screenshots containing credentials or a secret.

   If setup requires registration_url, client credentials or working authorization before revealing the callback, stop. Do not invent an endpoint. If DCR is confirmed, review a separate implementation limited to one operator-armed, single-use registration window with one exact verified HTTPS redirect URI, public client only, code plus S256 and this resource and scope. Reject additional redirects, metadata fetches, wildcards and unapproved grants. Registration alone must never authorize reads.

   Only after evidence review and explicit approval, with time left in the first 15 minutes, type `activate EXACT_CALLBACK` in terminal one. Require the verified canonical HTTPS callback without query, fragment, wildcard, credentials or custom port. This starts the existing private registration on the same socket. Verify unchanged issuer, endpoints and resource, and GET /mcp returning 405. Otherwise stop and repeat discovery under a newly approved URL. Never extend the 30-minute deadline.
4. Share only the origin, /mcp URL and public client ID. The participant starts the connection and gives the operator the eight-character reference shown on the consent page over the verified coordination channel. Never share the page URL, cookies, code, token or verifier. Verify who initiated the request before typing `approve REFERENCE` in terminal one. The operator command is stdin only. Within five minutes the participant taps Allow. The browser must present its own Secure HttpOnly cookie, original request and same-origin form submission. The internal one-use invitation is attached only to that exchange. No reusable secret is sent to Nova.
5. Verify two read tools, dog-1 and December 2026 skill counts 2, 4, 3. The agent can then write the fictional result into its Space. One approval per run, 15 minutes or 100 requests per grant, 12 pending transactions, 12 simultaneous connections, 16 KiB bodies, 60 requests/minute locally, 300 total and a 30-minute process deadline. A public caller can exhaust the trial. Stop instead of relaxing limits.
6. Type `revoke` and verify 401 on the same bearer. Stop cloudflared in terminal two, type `stop` in terminal one and verify the container is gone and discovery is no longer served. On failure stop the dedicated container with `podman stop fictional-once`. Remove the client and disposable stage. Never reconnect a stale hostname. Do not retain request or token logs.
