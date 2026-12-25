#!/usr/bin/env bash
set -Eeuo pipefail

candidate_image="${1:?candidate image tag required}"
recovery_image="${2:?recovery image tag required}"
candidate_id="$(docker image inspect -f '{{.Id}}' "$candidate_image")"
BASE_IMAGE="$(docker image inspect -f '{{.Id}}' "$recovery_image")"
test "$candidate_id" != "$BASE_IMAGE"

root="$(cd "$(dirname "$0")/.." && pwd)"
deploy_script="$root/scripts/deploy-backend-vps-manual.sh"
test -f "$deploy_script"
tmp="$(mktemp -d "${RUNNER_TEMP:-/tmp}/fast-ship-real-rollback.XXXXXXXX")"
project="g94rollback${GITHUB_RUN_ID:-local}$$"
export COMPOSE_PROJECT_NAME="$project"
infra="$tmp/infra"
mkdir -m 700 "$infra"
compose="$infra/compose.yml"
release="$infra/backend-release.yml"
backup="$infra/backend-release.rollback.yml"
scratch="$tmp/scratch"
mkdir -m 700 "$scratch"
recovery_tag="$recovery_image"
canary_hash=""
original_release=""
had_release=0
switched=0
postgres_id=""
compose_image="$BASE_IMAGE"
baseline_env=""
baseline_mounts=""
compose_hash=""
export BASE_IMAGE candidate_image recovery_image candidate_id
export infra compose release backup scratch recovery_tag canary_hash original_release had_release switched
export postgres_id compose_image baseline_env baseline_mounts compose_hash

cleanup() {
  docker compose -f "$compose" down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf -- "$tmp"
}
trap cleanup EXIT

cat >"$compose" <<YAML
services:
  postgres:
    image: postgres:17
    container_name: optimus-postgres
    environment:
      POSTGRES_USER: rollback_fixture
      POSTGRES_PASSWORD: rollback_fixture_only
      POSTGRES_DB: rollback_fixture
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U rollback_fixture -d rollback_fixture"]
      interval: 1s
      timeout: 1s
      retries: 30
    tmpfs:
      - /var/lib/postgresql/data
  backend:
    image: $recovery_image
    container_name: optimus-backend
    environment:
      DATABASE_URL: postgresql://rollback_fixture:rollback_fixture_only@optimus-postgres:5432/rollback_fixture
      PGSSLMODE: disable
      DATA_DIR: /data
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - 127.0.0.1:3000:3000
    volumes:
      - backend-data:/data
volumes:
  backend-data: {}
YAML

# Use the production rollback and failure-report functions verbatim from the
# installed Fast-Ship handler, while keeping every Compose/Docker object in an
# ephemeral project owned by this Linux CI job.
functions="$tmp/production-functions.sh"
sed -n '/# BEGIN deploy failure diagnostics/,/# END deploy failure diagnostics/p' "$deploy_script" >"$functions"
sed -n '/# BEGIN deploy rollback handler/,/# END deploy rollback handler/p' "$deploy_script" >>"$functions"
grep -q '^rollback() {' "$functions"
grep -q '^report_deploy_failure() {' "$functions"

# These helpers match the release script's container/image identity contract.
helpers="$tmp/test-contract.sh"
cat >"$helpers" <<'BASH'
compose_args=()
canary_args=()
compose_files() {
  compose_args=(-f "$compose")
  if [[ -n "$1" ]]; then compose_args+=(-f "$1"); fi
  compose_args+=("${canary_args[@]}")
}
compose_fingerprint() {
  test -f "$1" && test ! -L "$1" || return 1
  sha256sum "$1" | cut -d' ' -f1
}
env_fingerprint() {
  docker inspect -f '{{json .Config.Env}}' "$1" | python3 -c 'import json,sys; items=json.load(sys.stdin); d={};
for item in items:
 key,sep,value=item.partition("=")
 if not sep or key in d: raise SystemExit("invalid or duplicate environment key")
 d[key]=value
print(json.dumps(d,sort_keys=True,separators=(",",":")))' | sha256sum | cut -d' ' -f1
}
mount_fingerprint() {
  docker inspect -f '{{json .Mounts}}' "$1" | python3 -c 'import json,sys; m=json.load(sys.stdin); print(json.dumps(sorted((x["Type"],x["Source"],x["Destination"],x["RW"]) for x in m)))' | sha256sum | cut -d' ' -f1
}
assert_compose_image_matches_base() {
  local value="${1:-}" resolved=""
  [[ -n "$value" ]] || return 1
  resolved="$(docker image inspect -f '{{.Id}}' "$value")" || return 1
  [[ "$resolved" == "$BASE_IMAGE" ]]
}
BASH

source "$helpers"
compose_files ""
docker compose "${compose_args[@]}" up -d
postgres_id="$(docker compose "${compose_args[@]}" ps -q postgres)"
test -n "$postgres_id"
for attempt in $(seq 1 60); do
  if test "$(docker inspect -f '{{.State.Health.Status}}' "$postgres_id")" = healthy &&
     test "$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 1 http://127.0.0.1:3000/)" = 200; then
    break
  fi
  test "$attempt" -lt 60
  sleep 1
done
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$BASE_IMAGE"
docker exec optimus-backend node -e "require('node:fs').writeFileSync('/data/rollback-sentinel','kept-g94-data')"
compose_args=(-f "$compose")
docker compose "${compose_args[@]}" config --format json >"$scratch/before.json"
compose_hash="$(compose_fingerprint "$compose")"
baseline_env="$(env_fingerprint optimus-backend)"
baseline_mounts="$(mount_fingerprint optimus-backend)"
compose_image="$recovery_image"
export postgres_id compose_hash baseline_env baseline_mounts compose_image

# Transient startup failure: one failing HTTP sample, then healthy without a
# human action. The real image remains active and no rollback is invoked.
cat >"$release" <<YAML
services:
  backend:
    image: $candidate_image
    command: ["node", "-e", "let n=0;require('http').createServer((q,s)=>{n++;s.statusCode=n===1?503:200;s.end(String(n))}).listen(3000)"]
YAML
compose_files "$release"
docker compose "${compose_args[@]}" up -d --no-deps --no-build --force-recreate backend
ready=0
for attempt in $(seq 1 12); do
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 1 http://127.0.0.1:3000/ || true)"
  if [[ "$code" == 200 ]]; then ready=1; break; fi
  sleep 0.1
done
test "$ready" = 1
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$candidate_id"
printf 'TRANSIENT_STARTUP=RECOVERED_AUTOMATICALLY\n'

# Recreate the exact base contract, then force a persistent candidate startup
# failure. The ERR handler below invokes the production rollback function.
rm -f -- "$release"
compose_files ""
docker compose "${compose_args[@]}" up -d --no-deps --no-build --force-recreate backend
for attempt in $(seq 1 30); do
  if [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 1 http://127.0.0.1:3000/ || true)" == 200 ]]; then break; fi
  sleep 1
done
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$BASE_IMAGE"
test "$(docker exec optimus-backend node -e "process.stdout.write(require('node:fs').readFileSync('/data/rollback-sentinel','utf8'))")" = kept-g94-data

cat >"$release" <<YAML
services:
  backend:
    image: $candidate_image
    command: ["node", "-e", "process.exit(42)"]
YAML
compose_files "$release"
docker compose "${compose_args[@]}" up -d --no-deps --no-build --force-recreate backend
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$candidate_id"

cat >"$tmp/fail-after-switch.sh" <<'BASH'
#!/usr/bin/env bash
set -Eeuo pipefail
source "$1"
source "$2"
switched=1
deploy_stage=post_deploy_readiness
trap report_deploy_failure ERR
ready=0
for attempt in $(seq 1 12); do
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 1 http://127.0.0.1:3000/ || true)"
  if [[ "$code" == 200 ]]; then ready=1; break; fi
  sleep 0.1
done
test "$ready" -eq 1
BASH

set +e
bash "$tmp/fail-after-switch.sh" "$helpers" "$functions" >"$tmp/failure.log" 2>&1
failure_rc=$?
set -e
cat "$tmp/failure.log"
test "$failure_rc" -eq 1
grep -q 'deploy_failure stage=post_deploy_readiness' "$tmp/failure.log"
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$BASE_IMAGE"
recovery_ready=0
for attempt in $(seq 1 60); do
  if [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 1 http://127.0.0.1:3000/ || true)" == 200 ]]; then
    recovery_ready=1
    break
  fi
  sleep 1
done
test "$recovery_ready" = 1
test "$(docker inspect -f '{{.State.Health.Status}}' "$postgres_id")" = healthy
test "$(docker compose -f "$compose" ps -q postgres)" = "$postgres_id"
test "$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:3000/)" = 200
test "$(docker exec optimus-backend node -e "process.stdout.write(require('node:fs').readFileSync('/data/rollback-sentinel','utf8'))")" = kept-g94-data
printf 'PERSISTENT_STARTUP=DETECTED\nPRODUCTION_ROLLBACK_HANDLER=PASS\nRECOVERY_HTTP=200\nPOSTGRES_IDENTITY=PRESERVED\nDATA_SENTINEL=PRESERVED\n'
