# Stable fictional registration probe • preparation only

Stacked on reviewed PR #108. No tunnel, secret, DNS automation, account operation or production route ships with this patch. Run `bash check-probe.sh` from this directory for isolated tests. Local mode `--stable` fixes the issuer to https://tracker-dcr-lab.tanzer.systems and the listener to 127.0.0.1 port 18931. It pins automatically. Never enter a second origin. Quick mode still accepts only an exact Quick Tunnel origin.

## Account check before any provisioning decision

Use the existing admin account at [Cloudflare](https://dash.cloudflare.com/). Select the account owning tanzer.systems. Check the zone is active, DNS records and wildcard coverage, Workers routes, Access and redirect rules, TLS coverage, and any parent-domain cookies. Stop if production policy or private cookies could reach the probe. Check Networking → Tunnels for available capacity and Billing for the actual plan. The current public DNS lookup cannot establish ownership or quota. No upgrade, paid routing, new zone or purchase is part of the plan.

## Proposed resources subject to separate approval

One new remotely managed tunnel dedicated to the fictional probe, one exact proxied DNS hostname and one HTTP service pointing to 127.0.0.1 port 18931. Preserve Host and HTTPS forwarding and use a 404 fallback. No wildcard, private-network route, origin rewrite or other service. The public hostname must have a valid certificate before use. No production tunnel or credential reuse. Creating the tunnel needs Tunnel Edit and publishing the hostname needs DNS Edit. Use dashboard controls with the existing owner account.

Keep only the tunnel-specific connector token in a dedicated 1Password Personal item named Tracker fictional DCR connector. Verify vault ownership and availability first. Anyone with this token can run a connector. Deliver only via a restricted ephemeral read-only token file in a separate connector container with cloudflared's --token-file option. No vault or token mount in the probe, no command-line secret, logs, shell history, credentials in Git or shared account API token. Rotate or revoke separately when retired or compromised.

## External supervisor contract for a future approved run

Require fresh approval and confirmed client readiness. Use two disposable rootless containers sharing only an isolated network namespace. Disable port publishing, inherited proxies, account mounts and private or host routes. Verify actual routes. Use the previously reviewed read-only probe stage and independently verified connector binary with automatic protocol selection. Limit metrics to loopback. Use independent Podman --timeout 1680 for each container, including the namespace owner. Start a separate supervisor deadline of 1620 seconds from initial launch, including setup time. At the earliest cutoff tear down both containers by their captured IDs and discard the temporary secret file and network. Do not remove unrelated resources.

connector-receipt.mjs is a library, not a launcher. Attach guard to the foreground connector child with private pipes and a teardown callback before accepting traffic. Budget the entire launch with an outer 1620-second watchdog. Stop on probe exit, first registration result, any failed check, deadline or loss of control. Do not log raw connector output. Confirm actual container exit status separately if observing an attached Podman client. Fixed diagnostic categories are hints. Require authoritative DNS, TLS and public HTTP verification independently of connector events. Record only stage, time from launch, result class and process exit status or signal.

Follow REGISTRATION-PROBE.md for verification, arm, invoke, disarm and closure checks. The full probe remains ephemeral. After shutdown verify both discovery paths unavailable, containers absent and local port closed. The named hostname and tunnel configuration would persist while the connector is offline. Permanent decommissioning and DNS removal require a separate decision.

## Shutdown and verification contract

Supply `guard(child, emit, teardown, {verifyRemoved: containerCheck(probeId, connectorId)})` with two distinct immutable full IDs and private child stdout and stderr. Loss of either pipe initiates teardown. The returned stop function always returns the same completion promise. Await it before reporting closure. The initial stop reason only records intent.

Teardown must immediately begin removing both containers, honor its AbortSignal and keep command output private. The guard allows 10 seconds for teardown and another 5 seconds for independent verification, even after a failure. Only two explicit absent results from Podman confirm container removal. An error, timeout or missing verification cannot establish closure. Treat an unverified result as an incident requiring independent supervisor cleanup and recheck. Verify listener, temporary secret, network and external route separately. Keep the outer watchdog and both Podman timeouts armed independently of JavaScript, including when the process stalls or cleanup ignores cancellation.
