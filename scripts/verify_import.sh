#!/usr/bin/env bash
# Import a .penpot file into a throwaway local Penpot backend and report the result or the validation explanation.
#   scripts/verify_import.sh app.penpot
# Env: DOCKER="sudo docker" (default "docker"), PENPOT_VERSION (default 2.18), PORT (default 6061), KEEP=1 (leave it running).
# Uses its own compose project (appscreen-penpot-verify) and a 127.0.0.1-only port; touches nothing else.
set -euo pipefail
FILE=$(realpath "${1:?usage: verify_import.sh file.penpot}")
DOCKER=${DOCKER:-docker}
VER=${PENPOT_VERSION:-2.18}
PORT=${PORT:-6061}
WORK=$(mktemp -d)
trap '[ "${KEEP:-0}" = 1 ] || (cd "$WORK" && $DOCKER compose -f compose.yaml down -v >/dev/null 2>&1; rm -rf "$WORK")' EXIT
cd "$WORK"
cat > compose.yaml <<EOF
name: appscreen-penpot-verify
services:
  backend:
    image: penpotapp/backend:$VER
    depends_on:
      pg: {condition: service_healthy}
      valkey: {condition: service_healthy}
    ports: ["127.0.0.1:$PORT:6060"]
    volumes: [assets:/opt/data/assets]
    environment:
      PENPOT_FLAGS: enable-registration enable-login-with-password disable-email-verification disable-secure-session-cookies
      PENPOT_PUBLIC_URI: http://localhost:9001
      PENPOT_SECRET_KEY: verify-only-insecure-key
      PENPOT_DATABASE_URI: postgresql://pg/penpot
      PENPOT_DATABASE_USERNAME: penpot
      PENPOT_DATABASE_PASSWORD: penpot
      PENPOT_REDIS_URI: redis://valkey/0
      PENPOT_OBJECTS_STORAGE_BACKEND: fs
      PENPOT_OBJECTS_STORAGE_FS_DIRECTORY: /opt/data/assets
      PENPOT_HTTP_SERVER_MAX_BODY_SIZE: 367001600
      PENPOT_HTTP_SERVER_MAX_MULTIPART_BODY_SIZE: 367001600
      PENPOT_TELEMETRY_ENABLED: "false"
  pg:
    image: postgres:15
    healthcheck: {test: ["CMD-SHELL","pg_isready -U penpot"], interval: 2s, timeout: 10s, retries: 10}
    environment: {POSTGRES_DB: penpot, POSTGRES_USER: penpot, POSTGRES_PASSWORD: penpot}
  valkey:
    image: valkey/valkey:8.1
    healthcheck: {test: ["CMD-SHELL","valkey-cli ping | grep PONG"], interval: 1s, timeout: 3s, retries: 10}
volumes: {assets: {}}
EOF
$DOCKER compose -f compose.yaml up -d >/dev/null 2>&1
echo "waiting for Penpot $VER backend on 127.0.0.1:$PORT ..."
for _ in $(seq 1 60); do curl -fs "localhost:$PORT/readyz" >/dev/null 2>&1 && break; sleep 3; done
curl -fs "localhost:$PORT/readyz" >/dev/null || { echo "backend did not become ready"; exit 3; }
U=localhost:$PORT/api/rpc/command
J=(-H 'Content-Type: application/json' -H 'Accept: application/json')
PW='Verify-pass-123'
TOKEN=$(curl -s -X POST "$U/prepare-register-profile" "${J[@]}" -d "{\"email\":\"v@example.com\",\"password\":\"$PW\",\"fullname\":\"v\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s -X POST "$U/register-profile" "${J[@]}" -d "{\"token\":\"$TOKEN\"}" >/dev/null
curl -s -c jar -X POST "$U/login-with-password" "${J[@]}" -d "{\"email\":\"v@example.com\",\"password\":\"$PW\"}" >/dev/null
PROJ=$(curl -s -b jar "$U/get-profile" -H 'Accept: application/json' | python3 -c 'import sys,json;print(json.load(sys.stdin)["defaultProjectId"])')
START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -s -b jar -X POST "$U/import-binfile" -H 'Accept: application/json' -F "name=verify" -F "project-id=$PROJ" -F "file=@$FILE;type=application/octet-stream" > resp.txt
if grep -q '^event: end' resp.txt; then
  echo "IMPORT OK: $(grep -c '"~:section":"~:page"' resp.txt) pages processed, backend log clean:"
  ERRS=$($DOCKER compose -f compose.yaml logs backend --since "$START" 2>&1 | grep -cE ' E ' || true)
  echo "  error lines: $ERRS"
  FID=$($DOCKER compose -f compose.yaml exec -T pg psql -U penpot -d penpot -t -A -c "select id from file where deleted_at is null order by created_at desc limit 1")
  curl -s -b jar -X POST "$U/get-file" "${J[@]}" -d "{\"id\":\"$FID\",\"features\":[\"components/v2\",\"layout/grid\",\"design-tokens/v1\",\"variants/v1\",\"fdata/shape-data-type\",\"fdata/path-data\",\"fdata/objects-map\"]}" > file.json
  python3 - <<'PY'
import json
d = json.load(open("file.json"))["data"]
n = sum(len(p["objects"]) for p in d["pagesIndex"].values())
print("  imported: %d pages, %d shapes, %d library colours, %d typographies" % (len(d["pages"]), n, len(d.get("colors", {})), len(d.get("typographies", {}))))
PY
  exit 0
fi
echo "IMPORT FAILED. Response tail:"; tail -c 600 resp.txt; echo
echo "--- validation detail from the backend log (look for :path and :schema):"
$DOCKER compose -f compose.yaml logs backend --since "$START" 2>&1 | grep -E ' E |ExceptionInfo|dt:|:path|:schema|:value' | cut -c1-400 | head -40
exit 1
