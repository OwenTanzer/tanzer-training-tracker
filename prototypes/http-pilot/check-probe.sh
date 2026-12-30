#!/usr/bin/env bash
# No Worker, tunnel, account mounts, dependencies or external network.
set -euo pipefail
cd "$(dirname "$0")"
test "$(podman info --format '{{.Host.Security.Rootless}}')" = true
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
for file in registration.mjs registration-profiles.mjs; do
  git show "45152086942c35ad6022c6039fe58a323f0b992f:prototypes/http-pilot/$file" > "$stage/$file"
  cmp "$stage/$file" "$file"
done
cp connector-receipt.mjs registration-probe.mjs registration-probe.test.mjs "$stage/"
podman run --rm --pull=never --network none --http-proxy=false --read-only \
  --cap-drop=all --security-opt=no-new-privileges --log-driver=none --timeout 45 \
  --entrypoint /usr/local/bin/node -e HOME=/tmp -w /pilot -v "$stage:/pilot:ro" \
  docker.io/library/node:22-bookworm-slim --test registration-probe.test.mjs
