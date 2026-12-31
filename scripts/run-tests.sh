#!/usr/bin/env bash
# Runs all checks against the pretend Blynk, Upstash, Telegram and push service. Needs: npm install, openssl.
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TMP/key.pem" -out "$TMP/cert.pem" -days 1 -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" 2>/dev/null
read -r VPUB VPRIV <<< "$(node -e "const k=require('web-push').generateVAPIDKeys();console.log(k.publicKey+' '+k.privateKey)")"
SUB=$(node -e "const c=require('crypto');const e=c.createECDH('prime256v1');e.generateKeys();console.log(JSON.stringify([{endpoint:'https://127.0.0.1:9444/push/a',keys:{p256dh:e.getPublicKey().toString('base64url'),auth:c.randomBytes(16).toString('base64url')}}]))")
[ -d .next ] || npm run build
MOCK_PORT=9443 MOCK_TLS_PORT=9444 MOCK_TLS_KEY="$TMP/key.pem" MOCK_TLS_CERT="$TMP/cert.pem" node mock/blynk-mock.mjs > "$TMP/mock.log" 2>&1 &
MOCK_PID=$!
NODE_EXTRA_CA_CERTS="$TMP/cert.pem" BLYNK_SERVER=http://127.0.0.1:9443 BLYNK_TOKEN=test-token APP_PASSWORD=pw123 SESSION_SECRET=s3cret \
  VAPID_PUBLIC_KEY="$VPUB" VAPID_PRIVATE_KEY="$VPRIV" PUSH_SUBSCRIPTIONS="$SUB" \
  KV_REST_API_URL=http://127.0.0.1:9443/__redis KV_REST_API_TOKEN=x \
  TELEGRAM_API=http://127.0.0.1:9443 TELEGRAM_BOT_TOKEN=123:abc TELEGRAM_CHAT_IDS=111,222 \
  HOOK_SECRET=hook-secret TEST_PIN=V8 PORT=3100 npx next start -H 127.0.0.1 > "$TMP/next.log" 2>&1 &
APP_PID=$!
trap 'kill $MOCK_PID $APP_PID 2>/dev/null; rm -rf "$TMP"' EXIT
sleep 4
APP_URL=http://127.0.0.1:3100 node --test --test-concurrency=1 scripts/smoke.test.mjs scripts/alerts.test.mjs
