#!/usr/bin/env bash
# Offline only. No published ports, host network, account files or tunnel process.
set -euo pipefail
cd "$(dirname "$0")"
test "$(podman info --format '{{.Host.Security.Rootless}}')" = true
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
tests=(loopback.test.mjs registration.test.mjs)
case "${1:-}" in
  --registration-only) tests=(registration.test.mjs) ;;
  "") ;;
  *) exit 2 ;;
esac
cp registration.mjs registration-profiles.mjs registration.test.mjs loopback.mjs loopback.test.mjs worker.mjs oauth.mjs reader.mjs schema.sql "$stage/"
node -p "require('node:tls').rootCertificates.join('\\n')" > "$stage/roots.pem"
podman run --rm --pull=never --network none --http-proxy=false --read-only \
  --cap-drop=all --security-opt=no-new-privileges --log-driver=none \
  --entrypoint /usr/local/bin/node -e HOME=/tmp -w /pilot \
  -v "$stage:/pilot:ro" -v "$PWD/node_modules:/pilot/node_modules:ro" \
  -v "$stage/roots.pem:/etc/ssl/certs/ca-certificates.crt:ro" \
  docker.io/library/node:22-bookworm-slim --test "${tests[@]}"
