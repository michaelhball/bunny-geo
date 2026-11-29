#!/usr/bin/env bash
# Run from the repository root after building migs-geo:ci.
set -euo pipefail
export GEO_DEPLOY_CONFIG
GEO_DEPLOY_CONFIG=$(mktemp -d)
project="geo-private-test-$$"
compose=(docker compose -p "$project" -f compose.yaml -f compose.private.yaml -f "$GEO_DEPLOY_CONFIG/test.yaml")
cleanup() {
    "${compose[@]}" down -v >/dev/null 2>&1 || true
    rm -r "$GEO_DEPLOY_CONFIG"
}
trap cleanup EXIT
printf '%s\n' owner@example.com > "$GEO_DEPLOY_CONFIG/allowed-emails"
{
    echo OAUTH2_PROXY_CLIENT_ID=local-test
    echo OAUTH2_PROXY_CLIENT_SECRET=local-test
    echo "OAUTH2_PROXY_COOKIE_SECRET=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
} > "$GEO_DEPLOY_CONFIG/oauth.env"
# Use a disposable CA. Keep the same site address, matchers and upstream as production.
sed '/^geo\.mhsb\.me {/a\
    tls internal
' deploy/gce/Caddyfile > "$GEO_DEPLOY_CONFIG/Caddyfile"
cat > "$GEO_DEPLOY_CONFIG/test.yaml" <<'YAML'
services:
  geo:
    image: migs-geo:ci
    ports: !reset []
  login:
    ports: !reset []
  edge:
    image: caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
    network_mode: service:login
    volumes:
      - ${GEO_DEPLOY_CONFIG}/Caddyfile:/etc/caddy/Caddyfile:ro
YAML
if ! "${compose[@]}" up -d --no-build --wait --wait-timeout 120; then
    "${compose[@]}" logs --tail 30 login edge
    exit 1
fi
for _ in {1..15}; do
    if "${compose[@]}" cp edge:/data/caddy/pki/authorities/local/root.crt "$GEO_DEPLOY_CONFIG/root.crt" >/dev/null 2>&1; then break; fi
    sleep 1
done
"${compose[@]}" cp "$GEO_DEPLOY_CONFIG/root.crt" geo:/tmp/test-ca.crt
"${compose[@]}" exec -T geo node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {get} from 'node:https';
const ca = readFileSync('/tmp/test-ca.crt');
for (const path of ['/', '/browse', '/api/stats', '/api/backup', '/assets/test.js']) {
    const res = await new Promise((resolve, reject) => {
        get({ hostname: 'login', path, servername: 'geo.mhsb.me', ca,
            headers: {Host: 'geo.mhsb.me', Accept: 'text/html'} }, resolve).on('error', reject);
    });
    res.resume();
    assert.ok([302, 303].includes(res.statusCode), path + ' responded ' + res.statusCode);
    const url = new URL(res.headers.location, 'https://geo.mhsb.me');
    assert.ok(url.origin === 'https://accounts.google.com' ||
        (url.origin === 'https://geo.mhsb.me' && url.pathname.startsWith('/oauth2/')));
}
console.log('Private HTTPS routes require Google sign-in.');
JS
