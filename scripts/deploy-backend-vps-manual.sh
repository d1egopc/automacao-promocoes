#!/usr/bin/env bash
# Runs only from an explicit workflow_dispatch on main. Never uses /opt/optimus/backend.
set -Eeuo pipefail
deploy_stage=initialize
switched=0
had_release=0
# BEGIN deploy failure diagnostics
report_deploy_failure() {
  local rc=$?
  local line="${BASH_LINENO[0]:-unknown}"
  local stage="${deploy_stage:-unknown}"
  trap - ERR
  printf 'deploy_failure stage=%s line=%s exit_code=%s result=command_failed\n' "$stage" "$line" "$rc" >&2
  if [[ "${switched:-0}" == 1 ]]; then
    rollback "$rc"
  fi
  exit "$rc"
}
trap report_deploy_failure ERR
# END deploy failure diagnostics
umask 077

deploy_stage=validate_inputs
[[ "$SOURCE_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$BASE_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$BASE_IMAGE" =~ ^sha256:[0-9a-f]{64}$ ]]
image_strategy="${IMAGE_STRATEGY:-overlay}"
[[ "$image_strategy" == overlay || "$image_strategy" == full_image ]]
build_only="${OPTIMUS_BUILD_ONLY:-false}"
[[ "$build_only" == true || "$build_only" == false ]]
if [[ "$build_only" == true ]]; then
  [[ "$GITHUB_EVENT_NAME" == push || "$GITHUB_EVENT_NAME" == workflow_dispatch ]]
else
  test "$GITHUB_EVENT_NAME" = workflow_dispatch
fi
test "$GITHUB_REF" = refs/heads/main
sensor_mount_approved="${GARIMPEI_SENSOR_MOUNT_APPROVED:-false}"
[[ "$sensor_mount_approved" == true || "$sensor_mount_approved" == false ]]
sensor_guard="$GITHUB_WORKSPACE/scripts/garimpei-infra-guard.py"

deploy_stage=validate_source_checkout
source_dir="$GITHUB_WORKSPACE/release-source"
infra=/opt/optimus/infra
compose="$infra/compose.yml"
release="$infra/backend-release.yml"
ml_canary="$infra/backend-ml-canary.yml"
run_key="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
backup="$infra/backend-release.rollback-$run_key.yml"
test -f "$compose"
exec 9>"$infra/backend-release.lock"
flock -n 9
test "$(git -C "$source_dir" rev-parse HEAD)" = "$SOURCE_SHA"
test -z "$(git -C "$source_dir" status --porcelain)"
git -C "$source_dir" merge-base --is-ancestor "$BASE_SHA" "$SOURCE_SHA"
git -C "$source_dir" merge-base --is-ancestor "$SOURCE_SHA" "$GITHUB_SHA"
git -C "$source_dir" diff --check "$BASE_SHA" "$SOURCE_SHA"

# Every runtime delta must be named in the manual authorization. Documentation
# and tests are excluded from the image, and deleted runtime files fail closed.
deploy_stage=validate_runtime_allowlist
guardian_runtime="$(node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" prepare --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --release-mode "$image_strategy" --format value)"
guardian_mode="$(node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" prepare --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --release-mode "$image_strategy" --format mode)"
[[ "$guardian_mode" == overlay || "$guardian_mode" == full_image || "$guardian_mode" == baileys_buffer_patch || "$guardian_mode" == baileys_balanced_buffer_patch || "$guardian_mode" == baileys_bootstrap_observation || "$guardian_mode" == libsignal_log_aggregation || "$guardian_mode" == signal_retry_yield ]]
if [[ "$guardian_mode" == libsignal_log_aggregation ]]; then
  test "$build_only" = true
  test "$BASE_SHA" = 3fae6900069f0cb0fe41f3e3e94475c342af2895
  test "$BASE_IMAGE" = sha256:2358b30d9b123dcc1c7ffd628a316bdc52f55f06eb89aafedf5b0ec17ed3df6a
  test "$guardian_runtime" = modules/whatsapp/signal-aggregation.cjs,scripts/apply-libsignal-log-aggregation.cjs
fi
test -n "$guardian_runtime"
test "$RUNTIME_FILES" = "$guardian_runtime"
IFS=, read -r -a approved <<< "$RUNTIME_FILES"
test "${#approved[@]}" -gt 0
declare -A approved_set=()
# BEGIN runtime overlay validation helpers
validate_runtime_path() {
  local path="${1:-}"
  [[ "$path" =~ ^[A-Za-z0-9._/-]+$ ]] || return 1
  [[ "$path" != /* && "$path" != *..* && "$path" != .* ]] || return 1
  test -f "$source_dir/$path"
  test ! -L "$source_dir/$path"
}
for path in "${approved[@]}"; do
  validate_runtime_path "$path"
  test -z "${approved_set[$path]+present}"
  approved_set["$path"]=1
done
test -z "$(git -C "$source_dir" diff --name-only --diff-filter=D --no-renames "$BASE_SHA" "$SOURCE_SHA")"
declare -A changed_runtime=()
declare -A changed_runtime_status=()
record_runtime_change() {
  local status="$1" path="$2"
  if [[ "${guardian_mode:-overlay}" == baileys_balanced_buffer_patch || "${guardian_mode:-overlay}" == baileys_bootstrap_observation ]] && [[ "$path" == Dockerfile ]]; then
    # Exact recipe hash already required by the closed Guardian profile.
    return 0
  fi
  if [[ "$path" == optimus-capture/local-worker/magalu-image.js ]]; then
    test "$BASE_SHA" = 1b64c10bf5ad87020e3842d6cd9ffe8865b39ff6 || return 1
    test "$(git -C "$source_dir" rev-parse "${SOURCE_SHA}^{tree}")" = 9d860a5fc1086941cd27a94ce1f1cb233ba030f3 || return 1
    test "$(sha256sum "$source_dir/$path" | cut -d ' ' -f 1)" = 275bda43eb698de290c17c6e1294d5d53979576ded3af1fbf03f77ee21ddbbe6 || return 1
    return 0
  fi
  case "$path" in
    AGENTS.md|docs/*|tests/*|.github/*|scripts/deploy-backend-vps-manual.sh|scripts/maintenance-ci-sign.cjs|scripts/guardian-v1.cjs|scripts/full-image-runtime-manifest.cjs|scripts/verify-full-image-equivalence.cjs|scripts/benchmark-gerente-observability-v2.cjs|scripts/benchmark-garimpei-sensor24h.cjs|scripts/garimpei-infra-guard.py|scripts/garimpei-journal-cleanup.py) return 0 ;;
    optimus-capture/adapters/magalu.js|optimus-capture/local-worker/magalu-identity.js|optimus-capture/local-worker/task-runner.js|optimus-capture/local-worker/worker-client.js) return 0 ;;
  esac
  case "$status" in
    A|M) ;;
    *) echo "Unsupported runtime change type: $status $path" >&2; return 1 ;;
  esac
  test -n "${approved_set[$path]+present}"
  changed_runtime["$path"]=1
  changed_runtime_status["$path"]="$status"
}
while IFS=$'\t' read -r status path; do
  record_runtime_change "$status" "$path"
done < <(git -C "$source_dir" diff --name-status --no-renames "$BASE_SHA" "$SOURCE_SHA")
test "${#changed_runtime[@]}" -eq "${#approved_set[@]}"
for path in "${approved[@]}"; do test -n "${changed_runtime[$path]+present}"; done

# BEGIN exact G78 runtime reconciliation
validate_g78_runtime_reconciliation() {
  test "$BASE_SHA" = 52cbf97088484354f851a0152ae6abed2d6891ec || return 1
  test "$BASE_IMAGE" = sha256:266312628543c0b07632fe5acb71a242c85b711e545442d8fa2fc21e034d501d || return 1
  test "$guardian_runtime" = "index.js,marketplaces/inteligencia/classificador-categorias.js,marketplaces/inteligencia/evidencia-funcional.js,marketplaces/inteligencia/index.js,marketplaces/kabum/index.js,modules/engine/importer/importer.service.js,modules/inteligencia-universal/classification-v1.service.js,modules/inteligencia-universal/foundation-v1.service.js,utils/destinos.js" || return 1
  test "$(sha256sum "$source_dir/index.js" | cut -d' ' -f1)" = 3a3c685255d6da923e464829e9e36f768e16662127aedc23cd936160f2054059 || return 1
  test "$(sha256sum "$source_dir/marketplaces/inteligencia/classificador-categorias.js" | cut -d' ' -f1)" = 5c2483f6b603f51e86f7445ba4ff1f49101192327e17b3d01ecb354ff4507ab2 || return 1
  test "$(sha256sum "$source_dir/marketplaces/inteligencia/evidencia-funcional.js" | cut -d' ' -f1)" = 89c1d6c6f0a1a472a62f131e4d597cd15268d17fbe9a8f8d868bf3041c304daa || return 1
  test "$(sha256sum "$source_dir/marketplaces/inteligencia/index.js" | cut -d' ' -f1)" = 3007a2f880815bb38c8b6e71fbac3595a9c5f9d5b7fe3995d66a5b7a584f2f15 || return 1
  test "$(sha256sum "$source_dir/marketplaces/kabum/index.js" | cut -d' ' -f1)" = 0229419c66e52bd7b6ded7bb24930bd537efbaa3af526b6c7b05741e7473fa89 || return 1
  test "$(sha256sum "$source_dir/modules/engine/importer/importer.service.js" | cut -d' ' -f1)" = dd70726d3a29877dbad985f6a23f1cefd5900ad426aa6cd1a379627450a613ab || return 1
  test "$(sha256sum "$source_dir/modules/inteligencia-universal/classification-v1.service.js" | cut -d' ' -f1)" = 1834d0f785b7c31f8b86d68ccdf2a24f23871af285c886dcdbc98806744bdd6f || return 1
  test "$(sha256sum "$source_dir/modules/inteligencia-universal/foundation-v1.service.js" | cut -d' ' -f1)" = b535ea105c2464d1c8a44907f42fc35474aaeedf87bbdde1ef5fc2e12d0b7135 || return 1
  test "$(sha256sum "$source_dir/utils/destinos.js" | cut -d' ' -f1)" = 18cae8c0d2398a269900ab99d78bbae97afc75ea4b8feee21e4b7a450cf03dca || return 1
}
# END exact G78 runtime reconciliation

# Only the observed G79 Shopee URL-anchor preservation, not generic drift.
validate_g79_identity_runtime_reconciliation() {
  test "$BASE_SHA" = 498f000a933e328437fae384b31adc2c20475d6e || return 1
  test "$BASE_IMAGE" = sha256:0810f8da911dc9e0bdfd3497b4abb47e6ae11fbb48b7805aa9f7a552493bea63 || return 1
  test "$guardian_runtime" = "modules/engine/importer/adapters/aliexpress.adapter.js,modules/engine/importer/adapters/shopee.adapter.js" || return 1
  test "$(sha256sum "$source_dir/modules/engine/importer/adapters/aliexpress.adapter.js" | cut -d' ' -f1)" = 24891f6476c97e7412ff9221d6e4b479a303abcae30a63d54e9ae36fa5a95b33 || return 1
  test "$(sha256sum "$source_dir/modules/engine/importer/adapters/shopee.adapter.js" | cut -d' ' -f1)" = 48b6572a1e85a7cca4b243a6152f0263e7903f98f3bdb05a099fd963de6f0a5b || return 1
}

# Exact observed G81 runtime, with provenance recorded in the reviewed PR.
# The active file AND immutable base image must still match each observed pin.
validate_g81_marketplaces_runtime_reconciliation() {
  test "$BASE_SHA" = d83c8c97a972642d608b04cf9cab2e9ff348b9d7 || return 1
  test "$BASE_IMAGE" = sha256:6136f56d5d268ecbf32ec53a17e432ea7176deab9ffe0216f513ff7689f026a8 || return 1
  test "$guardian_runtime" = "marketplaces/aliexpress/importar.js,modules/engine/importer/adapters/magalu.adapter.js,modules/local-worker/local-worker.service.js,modules/local-worker/magalu-identity.contract.js" || return 1
  test "$(sha256sum "$source_dir/modules/local-worker/local-worker.service.js" | cut -d' ' -f1)" = 00e59893c276746f0dae8945683e2929b233be95831cac056270996b819b2053 || return 1
  test "$(sha256sum "$source_dir/modules/local-worker/magalu-identity.contract.js" | cut -d' ' -f1)" = bcbb7a3faee3da6188133a248a59c14b266988e135cf98fca387d32ae9b82b65 || return 1
  test "$(sha256sum "$source_dir/modules/engine/importer/adapters/magalu.adapter.js" | cut -d' ' -f1)" = fb74280a4a5de8e7dfa89f03c6816a4101802e38e67bbd0a92fe320f2bf5cc6f || return 1
  test "$(sha256sum "$source_dir/marketplaces/aliexpress/importar.js" | cut -d' ' -f1)" = 7763a2c3fccc073194567e5371c66d6c0fe4e2e85064292eee3b6a6d0ed9f58a || return 1
}

validate_runtime_overlay_path() {
  local path="$1" change_type="$2" base_entry="" image_state=""
  local source_hash="" checkout_hash="" base_hash="" image_hash=""
  [[ "$change_type" == A || "$change_type" == M ]] || return 1
  base_entry="$(git -C "$source_dir" ls-tree -r --name-only "$BASE_SHA" -- "$path")"
  source_hash="$(git -C "$source_dir" show "$SOURCE_SHA:$path" | sha256sum | cut -d' ' -f1)"
  checkout_hash="$(sha256sum "$source_dir/$path" | cut -d' ' -f1)"
  [[ "$source_hash" =~ ^[0-9a-f]{64}$ && "$checkout_hash" == "$source_hash" ]] || {
    echo "Candidate content/hash mismatch: $path" >&2
    return 1
  }
  image_state="$(docker exec optimus-backend sh -c 'if [ -L "$1" ]; then printf symlink; elif [ -f "$1" ]; then printf file; elif [ -e "$1" ]; then printf other; else printf absent; fi' sh "/app/$path")"
  case "$change_type" in
    A)
      test -z "$base_entry" || { echo "New runtime path already exists in base: $path" >&2; return 1; }
      test "$image_state" = absent || { echo "New runtime path already exists in active image: $path" >&2; return 1; }
      ;;
    M)
      test "$base_entry" = "$path" || { echo "Modified runtime path missing from base: $path" >&2; return 1; }
      test "$image_state" = file || { echo "Modified runtime path missing or not a regular file in active image: $path" >&2; return 1; }
      base_hash="$(git -C "$source_dir" show "$BASE_SHA:$path" | sha256sum | cut -d' ' -f1)"
      image_hash="$(docker exec optimus-backend sha256sum "/app/$path" | cut -d' ' -f1)"
      if [[ "$image_hash" != "$base_hash" ]]; then
        local observed_hash="" immutable_hash=""
        if validate_g78_runtime_reconciliation; then
        case "$path:$base_hash" in
          marketplaces/inteligencia/classificador-categorias.js:0494c5709797452bba9e63886a5a62ad2d016fd0a9d12f588b251fa93a3a6d61)
            observed_hash=1fd58da388e59329d9e6bdf9aae3426635ad9b68eb87aa97d95c7d7de781b00a ;;
          modules/engine/importer/importer.service.js:b8c860379e888fc85c2f3fb30d51e4049e6967dd8ac834d34ebc832793650789)
            observed_hash=e4d9d8fd6bfde76942c58902058cd260492fd3a09bc4f7b2af75e64c5cd827e3 ;;
          *) echo "Base image content/hash mismatch: $path" >&2; return 1 ;;
        esac
        elif validate_g79_identity_runtime_reconciliation; then
          test "$path:$base_hash" = modules/engine/importer/adapters/shopee.adapter.js:41b60b58944863d8008511a389939df603c6fa07a5a2ebb2a5be50f4c4c33259 || return 1
          observed_hash=2f1cf02abf5ac42c111db712ae951c78e7607d5e6e4188c8870e034784e4b7bf
        elif validate_g81_marketplaces_runtime_reconciliation; then
          case "$path:$base_hash" in
            modules/local-worker/local-worker.service.js:6da3fd9d164809571107ea962c7a59f49d9340e196943d5016a9b925470c6049) observed_hash=00e59893c276746f0dae8945683e2929b233be95831cac056270996b819b2053 ;;
            modules/local-worker/magalu-identity.contract.js:01f5eb62a8f5aaf8bdea9ec99a92ef9d761558ccb3bc66bcb06b3d6a38b74ce0) observed_hash=bcbb7a3faee3da6188133a248a59c14b266988e135cf98fca387d32ae9b82b65 ;;
            modules/engine/importer/adapters/magalu.adapter.js:27b8c4614d4c128e7d99de39e00e407604a510c32a7160093f47c7d83dd3c3ea) observed_hash=af143e83d7f0bb02c3712a7f76926a6489bbb0c92cd6ef4876a83ef0862b5e16 ;;
            marketplaces/aliexpress/importar.js:cc7b2cbfd92385cceac866fbebf8d07d3479820cdff00f715570d14ced261f97) observed_hash=407e07d64228ea748dde986a03f2f657c48623d5bfc3c398b9ffbf892f9c51c7 ;;
            *) return 1 ;;
          esac
        elif [[ "$BASE_SHA:${BASE_IMAGE:-}:$path:$base_hash:$source_hash" == \
          "4a580338623493a6c67ca50baa6e9ed7398ea996:sha256:45e6123f9f1bde06f752777483c23a1dd8678d227a602a4f413f8e3343660052:modules/engine/auto-clean/recurring-lane.js:e08aaced2dc9d7a18d95c0dcb1e3d112da9e497dc393b8413d79ecd83346c571:d34082ccbe45caf387a88ebefbca757301c4e8dc08c58324dfb6252f61871dcc" ]]; then
          # Historical G50 overlay (356e7e99), with its throttling and cancellation retained.
          observed_hash=b6d7e214dcd7813878dd5bc41e42ee096becd5888731f9e5f703383646e70fb6
        else
          echo "Base image content/hash mismatch: $path" >&2; return 1
        fi
        test "$image_hash" = "$observed_hash" || return 1
        immutable_hash="$(docker run --rm --network none --read-only --entrypoint sha256sum "$BASE_IMAGE" "/app/$path" | cut -d' ' -f1)"
        test "$immutable_hash" = "$observed_hash" || return 1
        printf 'runtime_base_reconciled path=%s git_sha256=%s image_sha256=%s immutable_sha256=%s\n' "$path" "$base_hash" "$image_hash" "$immutable_hash"
      fi
      [[ "$base_hash" =~ ^[0-9a-f]{64}$ ]] || return 1
      ;;
  esac
}
# END runtime overlay validation helpers

# Prove that the advertised rollback image is the actual running image.
deploy_stage=validate_production_baseline
active_id="$(docker inspect -f '{{.Image}}' optimus-backend)"
test "$active_id" = "$BASE_IMAGE"
test "$(docker image inspect -f '{{.Id}}' "$BASE_IMAGE")" = "$BASE_IMAGE"
postgres_id="$(docker compose -f "$compose" ps -q postgres)"
test -n "$postgres_id"
test "$(docker inspect -f '{{.State.Health.Status}}' "$postgres_id")" = healthy
test "$(docker inspect -f '{{.State.Status}}' optimus-backend)" = running
# Image-only closed builds never activate the backend. Activation health gates remain in Maintenance.
g68_queue_build=false
if [[ "$build_only" == true && "$guardian_mode" == overlay &&
      "$BASE_SHA" == 38b1bd309e6341a3bbfedc50f213aa7bf68f9c1f &&
      "$BASE_IMAGE" == sha256:38111dff0021c65d707412840bc9d2f6f72324e992c094afbbcf716a7eceeb62 &&
      "$guardian_runtime" == modules/whatsapp/socket-listener-lifecycle.service.js ]]; then
  git -C "$source_dir" merge-base --is-ancestor d0ed9d251b98b3d1092f6fc217e948b1acd0ed6f "$SOURCE_SHA"
  test "$(sha256sum "$source_dir/$guardian_runtime" | cut -d' ' -f1)" = f9950095f0594c580f9c667dfcded896ab1cbbc9aaf68bedf815286788d7315a
  g68_queue_build=true
elif [[ "$guardian_mode" == signal_retry_yield ]]; then
  test "$build_only" = true
  test "$BASE_SHA" = ba46307160bf9d7de77ef489f25f2036981809f1
  test "$BASE_IMAGE" = sha256:960b059ce0a84a89487a487033c8a0c68e69a280aac3af6ec4a48fd684dadd79
  test "$guardian_runtime" = modules/whatsapp/g69-signal-recovery.cjs
  test "$(sha256sum "$source_dir/$guardian_runtime" | cut -d' ' -f1)" = b90b57e2f6b1d952576083f3bf8ecc2b663f98e5218fcdaf0075a72be8e27ca0
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$BASE_IMAGE" /app/node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js | cut -d' ' -f1)" = 0f0b8333d8a4946bc169ec17fb6e77e4f46b3473231a778dadc51b096d70e8ed
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$BASE_IMAGE" /app/node_modules/libsignal/src/session_cipher.js | cut -d' ' -f1)" = c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc
elif [[ "$build_only" != true || "$guardian_mode" != libsignal_log_aggregation ]]; then
  healthy=0
  for sample in 1 2 3; do
    code=000
    if code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:3000/); then
      if [[ "$code" == 200 ]]; then healthy=$((healthy+1)); fi
    fi
    printf 'baseline_http sample=%s code=%s\n' "$sample" "$code"
    if [[ "$healthy" -ge 2 ]]; then break; fi
    if [[ "$sample" -lt 3 ]]; then sleep 2; fi
  done
  test "$healthy" -ge 2
fi
docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Type}}{{end}}{{end}}' optimus-backend | grep -Fx bind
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
baseline_env="$(env_fingerprint optimus-backend)"
baseline_mounts="$(mount_fingerprint optimus-backend)"
docker inspect -f '{{json .HostConfig.Ulimits}}' optimus-backend | python3 -c 'import json,sys; u=json.load(sys.stdin); core=[x for x in u if x.get("Name")=="core"]; assert len(core)==1 and core[0]["Soft"]==0 and core[0]["Hard"]==0'

# Existing paths must match the published base byte-for-byte. New paths are
# accepted only when absent from both that base tree and the active image.
# Every candidate path must match the authorized source commit.
deploy_stage=validate_runtime_hashes
if [[ "$guardian_mode" == full_image ]]; then
  for path in "${approved[@]}"; do
    source_hash="$(git -C "$source_dir" show "$SOURCE_SHA:$path" | sha256sum | cut -d' ' -f1)"
    checkout_hash="$(sha256sum "$source_dir/$path" | cut -d' ' -f1)"
    [[ "${changed_runtime_status[$path]}" == A || "${changed_runtime_status[$path]}" == M ]]
    [[ "$source_hash" =~ ^[0-9a-f]{64}$ && "$checkout_hash" == "$source_hash" ]]
  done
else
  for path in "${approved[@]}"; do
    validate_runtime_overlay_path "$path" "${changed_runtime_status[$path]}"
  done
fi

# The exceptional dependency build is authorized by exact Guardian hashes.
# Only inspect these three fixed library files; never read auth/env or /data.
if [[ "$guardian_mode" == baileys_buffer_patch || "$guardian_mode" == baileys_balanced_buffer_patch || "$guardian_mode" == baileys_bootstrap_observation ]]; then
  deploy_stage=validate_baileys_dependency_base
  test "$(docker exec optimus-backend node -p "require('/app/node_modules/@whiskeysockets/baileys/package.json').version")" = 6.7.22
  dependency_count=0
  while IFS=$'\t' read -r dependency expected_hash; do
    if [[ "$guardian_mode" == baileys_balanced_buffer_patch ]]; then
      test "$dependency" = lib/Utils/event-buffer.js
    elif [[ "$guardian_mode" == baileys_bootstrap_observation ]]; then
      [[ "$dependency" == lib/Utils/event-buffer.js || "$dependency" == lib/Socket/socket.js || "$dependency" == lib/Socket/chats.js || "$dependency" == lib/Socket/messages-recv.js ]]
    else
      [[ "$dependency" == lib/Socket/socket.js || "$dependency" == lib/Socket/chats.js || "$dependency" == lib/Socket/messages-recv.js ]]
    fi
    [[ "$expected_hash" =~ ^[0-9a-f]{64}$ ]]
    test "$(docker exec optimus-backend sh -c 'if [ -L "$1" ]; then printf symlink; elif [ -f "$1" ]; then printf file; else printf absent; fi' sh "/app/node_modules/@whiskeysockets/baileys/$dependency")" = file
    test "$(docker exec optimus-backend sha256sum "/app/node_modules/@whiskeysockets/baileys/$dependency" | cut -d' ' -f1)" = "$expected_hash"
    dependency_count=$((dependency_count + 1))
  done < <(node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" prepare --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --format dependencies-before)
  if [[ "$guardian_mode" == baileys_balanced_buffer_patch ]]; then test "$dependency_count" -eq 1; elif [[ "$guardian_mode" == baileys_bootstrap_observation ]]; then test "$dependency_count" -eq 4; else test "$dependency_count" -eq 3; fi
fi

# Closed profile reads immutable base dependency bytes, never auth/session data.
if [[ "$guardian_mode" == libsignal_log_aggregation ]]; then
  deploy_stage=verify_libsignal_base
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$BASE_IMAGE" /app/node_modules/libsignal/src/session_cipher.js | cut -d' ' -f1)" = 031b3282489ffec6a0cab23520bdf956a5bf4d15c57cb868e89fa6643255cd2b
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$BASE_IMAGE" /app/node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js | cut -d' ' -f1)" = 0f0b8333d8a4946bc169ec17fb6e77e4f46b3473231a778dadc51b096d70e8ed
fi

# Preserve only the supported, ordered Compose files declared by the live backend.
compose_files() {
  compose_args=(-f "$compose")
  if [[ -n "$1" ]]; then compose_args+=(-f "$1"); fi
  compose_args+=("${canary_args[@]}")
}

compose_fingerprint() {
  test -f "$1" && test ! -L "$1" || return 1
  sha256sum "$1" | cut -d' ' -f1
}

deploy_stage=prepare_release_artifacts
scratch="$(mktemp -d)"
staging="$(mktemp -p "$infra" .backend-release.XXXXXXXX.yml)"
had_release=0
switched=0
cleanup() { rm -rf -- "$scratch"; rm -f -- "$staging"; }
# BEGIN deploy rollback handler
rollback() {
  local rc="${1:-$?}"
  trap - ERR
  if test "$switched" = 1; then
    if test "$had_release" = 1; then cp -p -- "$backup" "$release"; else rm -f -- "$release"; fi
    compose_files "$original_release"
    if ! test "$(compose_fingerprint "$compose")" = "$compose_hash" ||
       ! test "$(docker image inspect -f '{{.Id}}' "$recovery_tag")" = "$BASE_IMAGE" ||
       { [[ -n "$canary_hash" ]] && ! test "$(compose_fingerprint "$ml_canary")" = "$canary_hash"; } ||
       ! docker compose "${compose_args[@]}" config --format json > "$scratch/rollback.json" ||
       ! cmp -s "$scratch/before.json" "$scratch/rollback.json" ||
       ! assert_compose_image_matches_base "$compose_image"; then
      echo 'CRITICAL: rollback Compose or recovery image mismatch' >&2
      exit "$rc"
    fi
    if ! docker compose "${compose_args[@]}" up -d --no-deps --no-build --force-recreate backend ||
       ! test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$BASE_IMAGE" ||
       ! test "$(env_fingerprint optimus-backend)" = "$baseline_env" ||
       ! test "$(mount_fingerprint optimus-backend)" = "$baseline_mounts" ||
       ! test "$(docker compose "${compose_args[@]}" ps -q postgres)" = "$postgres_id"; then
      echo 'CRITICAL: rollback verification failed' >&2
    fi
  fi
  exit "$rc"
}
# END deploy rollback handler
trap cleanup EXIT

deploy_stage=validate_compose_baseline
compose_hash="$(compose_fingerprint "$compose")"
original_release=""
release_fingerprint=absent
if test -e "$release" || test -L "$release"; then
  original_release="$release"
  release_fingerprint="$(compose_fingerprint "$release")"
fi
expected_files="$compose${original_release:+,$original_release}"
active_files="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' optimus-backend)"
canary_args=()
canary_hash=""
case "$active_files" in
  "$expected_files") ;;
  "$expected_files,$ml_canary")
    canary_hash="$(compose_fingerprint "$ml_canary")"
    canary_args=(-f "$ml_canary")
    ;;
  *) echo 'Unsupported active backend Compose file list' >&2; false ;;
esac
compose_files "$original_release"
docker compose "${compose_args[@]}" config --format json > "$scratch/before.json"
docker image inspect -f '{{json .Config.Env}}' "$BASE_IMAGE" > "$scratch/image-env.json"
docker inspect -f '{{json .Config.Env}}' optimus-backend > "$scratch/live-env.json"
python3 - "$scratch/before.json" "$scratch/image-env.json" "$scratch/live-env.json" <<'PY'
import json, sys

compose, image_env, live_env = (json.load(open(path)) for path in sys.argv[1:])
expected = dict(item.split("=", 1) for item in (image_env or []))
for key, value in compose["services"]["backend"].get("environment", {}).items():
    if value is None:
        expected.pop(key, None)
    else:
        expected[key] = str(value)
if expected != dict(item.split("=", 1) for item in (live_env or [])):
    raise SystemExit("Effective Compose backend environment differs from running backend")
PY
docker inspect -f '{{json .Mounts}}' optimus-backend > "$scratch/mounts-before.json"
sensor_mount_before="$(python3 "$sensor_guard" mode "$scratch/before.json")"
sensor_mount_selected=false
if [[ "$sensor_mount_before" == present || "$sensor_mount_approved" == true ]]; then
  sensor_mount_selected=true
  python3 "$sensor_guard" path
  test "$(docker exec optimus-backend id -u)" = 1000
  test "$(docker exec optimus-backend id -g)" = 1000
fi
if [[ "$sensor_mount_before" == absent && "$sensor_mount_approved" == true ]]; then
  # Closed opt-in, candidate ancestry and retention service must be proven before changing mounts.
  git -C "$source_dir" merge-base --is-ancestor 711f864885710e03324735abbdef708d2f6f6d19 "$SOURCE_SHA"
  test -f "$source_dir/modules/radar/ingress-sensor-journal.js"
  test "$(sha256sum /opt/optimus/infra/garimpei-journal-cleanup.py | cut -d' ' -f1)" = "$(sha256sum "$GITHUB_WORKSPACE/scripts/garimpei-journal-cleanup.py" | cut -d' ' -f1)"
  test ! -L /opt/optimus/infra/garimpei-journal-cleanup.py
  for unit in garimpei-sensor-cleanup.service garimpei-sensor-cleanup.timer; do
    test ! -L "/etc/systemd/system/$unit"
    test "$(sha256sum "/etc/systemd/system/$unit" | cut -d' ' -f1)" = "$(sha256sum "$GITHUB_WORKSPACE/docs/infra/$unit" | cut -d' ' -f1)"
  done
  systemctl is-enabled --quiet garimpei-sensor-cleanup.timer
  systemctl is-active --quiet garimpei-sensor-cleanup.timer
fi
python3 - "$scratch/before.json" <<'PY'
import json, sys
config = json.load(open(sys.argv[1]))
image = config['services']['backend']['image']
if not isinstance(image, str) or not image.strip():
    raise SystemExit('Compose backend image is missing')
if 'build' in config['services']['backend']:
    raise SystemExit('Unexpected build context in production Compose')
PY
compose_image="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["services"]["backend"]["image"])' "$scratch/before.json")"
assert_compose_image_matches_base() {
  local compose_image="${1:-}"
  [[ -n "$compose_image" ]] || return 1
  local resolved_image_id
  resolved_image_id="$(docker image inspect -f '{{.Id}}' "$compose_image")" || return 1
  [[ "$resolved_image_id" == "$BASE_IMAGE" ]]
}
if ! assert_compose_image_matches_base "$compose_image"; then
  printf 'deploy_failure stage=%s line=%s exit_code=1 result=compose_image_mismatch\n' "$deploy_stage" "$LINENO" >&2
  echo 'Compose backend image does not resolve to the running rollback image'
  exit 1
fi

# Build in a clean Actions checkout, using the verified running image as base.
# Never git pull, build or edit the detached, dirty production checkout.
deploy_stage=build_candidate_image
base_tag="local/optimus-deploy-base:$run_key"
recovery_tag="local/optimus-backend-recovery:$run_key"
candidate_tag="local/optimus-backend:$SOURCE_SHA-$run_key"
if docker image inspect "$base_tag" >/dev/null 2>&1; then
  test "$(docker image inspect -f '{{.Id}}' "$base_tag")" = "$BASE_IMAGE"
else
  docker tag "$BASE_IMAGE" "$base_tag"
fi
if docker image inspect "$recovery_tag" >/dev/null 2>&1; then
  test "$(docker image inspect -f '{{.Id}}' "$recovery_tag")" = "$BASE_IMAGE"
else
  docker tag "$BASE_IMAGE" "$recovery_tag"
fi
test "$(docker image inspect -f '{{.Id}}' "$recovery_tag")" = "$BASE_IMAGE"
if [[ "$guardian_mode" == full_image ]]; then
  deploy_stage=build_and_compare_full_image
  docker inspect -f '{{json .Mounts}}' optimus-backend | python3 -c 'import json,sys; mounts=json.load(sys.stdin); assert not any(item["Destination"] == "/app" or item["Destination"].startswith("/app/") for item in mounts)'
  if docker image inspect "$candidate_tag" >/dev/null 2>&1; then
    echo 'Refusing to replace an existing build tag' >&2
    false
  fi
  node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" full-image-dockerfile --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --base-tag "$base_tag" > "$scratch/Dockerfile"
  docker build --pull=false --network=none -f "$scratch/Dockerfile" -t "$candidate_tag" "$source_dir"
else
  node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" build-dockerfile --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --base-tag "$base_tag" > "$scratch/Dockerfile"
  docker build --pull=false --network=none -f "$scratch/Dockerfile" -t "$candidate_tag" "$source_dir"
fi
candidate_id="$(docker image inspect -f '{{.Id}}' "$candidate_tag")"
[[ "$candidate_id" =~ ^sha256:[0-9a-f]{64}$ ]]
docker run --rm --network none --entrypoint node "$candidate_tag" --check /app/index.js
if [[ "$build_only" == true && ( "$guardian_mode" == overlay || "$guardian_mode" == libsignal_log_aggregation || "$guardian_mode" == signal_retry_yield ) ]]; then
  deploy_stage=verify_candidate_runtime_files
  for path in "${approved[@]}"; do
    source_hash="$(git -C "$source_dir" show "$SOURCE_SHA:$path" | sha256sum | cut -d' ' -f1)"
    candidate_hash="$(docker run --rm --network none --entrypoint sha256sum "$candidate_tag" "/app/$path" | cut -d' ' -f1)"
    test "$candidate_hash" = "$source_hash"
    case "$path" in *.js|*.cjs|*.mjs) docker run --rm --network none --entrypoint node "$candidate_tag" --check "/app/$path" ;; esac
  done
fi
if [[ "$guardian_mode" == full_image ]]; then
  deploy_stage=verify_full_image_runtime_equivalence
  manifest_script="$source_dir/scripts/full-image-runtime-manifest.cjs"
  test -f "$manifest_script"
  manifest_from_image() {
    local image="$1" destination="$2"
    cat "$manifest_script" | docker run --rm -i --network none --entrypoint node "$image" - > "$destination"
  }
  cat "$manifest_script" | docker exec -i optimus-backend node - > "$scratch/active-runtime.json"
  manifest_from_image "$BASE_IMAGE" "$scratch/base-runtime.json"
  manifest_from_image "$candidate_tag" "$scratch/candidate-runtime.json"
  approved_full_changes="$(node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" prepare --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --release-mode full_image --format full-image-changes)"
  node "$source_dir/scripts/verify-full-image-equivalence.cjs" \
    --active "$scratch/active-runtime.json" --base "$scratch/base-runtime.json" \
    --candidate "$scratch/candidate-runtime.json" --changes "$approved_full_changes"
fi
if [[ "$guardian_mode" == baileys_buffer_patch || "$guardian_mode" == baileys_balanced_buffer_patch || "$guardian_mode" == baileys_bootstrap_observation ]]; then
  deploy_stage=verify_baileys_dependency_image
  dependency_count=0
  while IFS=$'\t' read -r dependency expected_hash; do
    if [[ "$guardian_mode" == baileys_balanced_buffer_patch ]]; then
      test "$dependency" = lib/Utils/event-buffer.js
    elif [[ "$guardian_mode" == baileys_bootstrap_observation ]]; then
      [[ "$dependency" == lib/Utils/event-buffer.js || "$dependency" == lib/Socket/socket.js || "$dependency" == lib/Socket/chats.js || "$dependency" == lib/Socket/messages-recv.js ]]
    else
      [[ "$dependency" == lib/Socket/socket.js || "$dependency" == lib/Socket/chats.js || "$dependency" == lib/Socket/messages-recv.js ]]
    fi
    [[ "$expected_hash" =~ ^[0-9a-f]{64}$ ]]
    test "$(docker run --rm --network none --entrypoint sha256sum "$candidate_tag" "/app/node_modules/@whiskeysockets/baileys/$dependency" | cut -d' ' -f1)" = "$expected_hash"
    dependency_count=$((dependency_count + 1))
  done < <(node "$GITHUB_WORKSPACE/scripts/guardian-v1.cjs" prepare --repo "$source_dir" --base "$BASE_SHA" --source "$SOURCE_SHA" --format dependencies-after)
  if [[ "$guardian_mode" == baileys_balanced_buffer_patch ]]; then test "$dependency_count" -eq 1; elif [[ "$guardian_mode" == baileys_bootstrap_observation ]]; then test "$dependency_count" -eq 4; else test "$dependency_count" -eq 3; fi
fi

if [[ "$guardian_mode" == signal_retry_yield ]]; then
  deploy_stage=verify_signal_retry_yield
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$candidate_id" /app/node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js | cut -d' ' -f1)" = 1c36c2b48b39b95785d6fee817d413c65577e26aafddbeddb61ff0f581b74c4f
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$candidate_id" /app/node_modules/libsignal/src/session_cipher.js | cut -d' ' -f1)" = 5091546d0ae5e32f2b9ca2d02da28829f0554c78d554a1d89a044a3a89e01c1c
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$candidate_id" /app/modules/whatsapp/signal-aggregation.cjs | cut -d' ' -f1)" = 13c4567958dceb9ba44dbae5ca821aeaf414b2857b3386d17080bcbb10ab2ca3
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint node "$candidate_id" "/app/$guardian_runtime" --check /app
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint node "$candidate_id" -e 'require("/app/node_modules/libsignal/src/session_cipher.js");require("/app/modules/whatsapp/signal-aggregation.cjs");import("file:///app/node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js").then(m=>{if(typeof m.makeMessagesRecvSocket!=="function") process.exitCode=1})'
fi
if [[ "$g68_queue_build" == true ]]; then
  deploy_stage=verify_g68_closed_queue
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$candidate_id" "/app/$guardian_runtime" | cut -d' ' -f1)" = f9950095f0594c580f9c667dfcded896ab1cbbc9aaf68bedf815286788d7315a
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint node "$candidate_id" -e 'const m=require("/app/modules/whatsapp/socket-listener-lifecycle.service.js"); if(typeof m.marcarSocketAtual!=="function")process.exit(1)'
fi

if [[ "$guardian_mode" == libsignal_log_aggregation || "$g68_queue_build" == true ]]; then
  deploy_stage=verify_libsignal_candidate
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$candidate_id" /app/node_modules/libsignal/src/session_cipher.js | cut -d' ' -f1)" = c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc
  test "$(docker run --rm --network none --read-only --entrypoint sha256sum "$candidate_id" /app/node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js | cut -d' ' -f1)" = 0f0b8333d8a4946bc169ec17fb6e77e4f46b3473231a778dadc51b096d70e8ed
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint node "$candidate_id" /app/scripts/apply-libsignal-log-aggregation.cjs --check /app
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint node "$candidate_id" -e 'require("/app/node_modules/libsignal/src/session_cipher.js"); require("/app/modules/whatsapp/signal-aggregation.cjs"); console.log("libsignal_effective_load=PASS")'
fi

if [[ "$build_only" == true ]]; then
  base_ref="$BASE_IMAGE"
  candidate_ref="$candidate_id"
  python3 - "$SOURCE_SHA" "$BASE_SHA" "$BASE_IMAGE" "$candidate_id" "$candidate_tag" "$guardian_runtime" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" "$base_ref" "$candidate_ref" <<'PY'
import json, sys
source, base, base_image, candidate, tag, runtime, run_id, attempt, base_ref, candidate_ref = sys.argv[1:]
print(json.dumps(dict(action="candidate_built", sourceSha=source, baseSha=base,
    baseImage=base_image, candidateImage=candidate, candidateTag=tag,
    runtimeFiles=runtime.split(","), runId=run_id, runAttempt=attempt, baseRef=base_ref, candidateRef=candidate_ref,
    published=False), separators=(",", ":")))
PY
  exit 0
fi

# A persistent Compose overlay changes only backend.image. The base Compose,
# env_file, secrets, mounts, ports, networks and PostgreSQL are untouched.
deploy_stage=validate_compose_overlay
if test -f "$release"; then
  # Preserve every previously approved overlay setting (for example SHADOW
  # flags and the bounded journal mount). Replace only backend.image; the
  # effective-Compose guard below still rejects any additional delta.
  python3 - "$release" "$staging" "$candidate_tag" <<'PY'
import re
import sys

source, destination, image = sys.argv[1:]
if not re.fullmatch(r"local/optimus-backend:[0-9a-f]{40}-[0-9]+-[0-9]+", image):
    raise SystemExit("invalid candidate image reference")

with open(source, "r", encoding="utf-8", newline="") as handle:
    lines = handle.readlines()

in_services = False
in_backend = False
matches = 0
image_line = re.compile(r"^( {4}image:\s*)([^\s#]+)(\s*(?:#.*)?)(\r?\n?)$")
for index, line in enumerate(lines):
    body = line.rstrip("\r\n")
    if re.match(r"^services:\s*(?:#.*)?$", body):
        in_services = True
        in_backend = False
        continue
    if in_services and re.match(r"^[^ ]", body) and body and not body.startswith("#"):
        in_services = False
        in_backend = False
    if in_services and re.match(r"^  backend:\s*(?:#.*)?$", body):
        in_backend = True
        continue
    if in_backend and re.match(r"^  [^ ]", body) and not re.match(r"^  backend:", body):
        in_backend = False
    if not in_backend:
        continue
    match = image_line.match(line)
    if match:
        lines[index] = f"{match.group(1)}{image}{match.group(3)}{match.group(4)}"
        matches += 1

if matches != 1:
    raise SystemExit("backend release overlay must contain exactly one services.backend.image")

with open(destination, "w", encoding="utf-8", newline="") as handle:
    handle.writelines(lines)
PY
else
  printf 'services:\n  backend:\n    image: %s\n' "$candidate_tag" > "$staging"
fi
if [[ "$sensor_mount_selected" == true ]]; then
  compose_files "$staging"
  docker compose "${compose_args[@]}" config --format json > "$scratch/staging-before-sensor.json"
  if [[ "$(python3 "$sensor_guard" mode "$scratch/staging-before-sensor.json")" == absent ]]; then
    printf '    volumes:\n      - type: bind\n        source: /opt/optimus/observability/garimpei-sensor\n        target: /var/log/optimus/garimpei-sensor\n        bind:\n          create_host_path: false\n' >> "$staging"
  fi
fi
compose_files "$staging"
docker compose "${compose_args[@]}" config --format json > "$scratch/after.json"
test "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["services"]["backend"]["image"])' "$scratch/after.json")" = "$candidate_tag"
if ! python3 "$sensor_guard" compose "$scratch/before.json" "$scratch/after.json" "$sensor_mount_approved"; then
  echo 'Effective Compose changed beyond backend image or explicitly approved sensor mount'
  false
fi
test "$(docker image inspect -f '{{.Id}}' "$candidate_tag")" = "$candidate_id"
if test "$release_fingerprint" = absent; then
  test ! -e "$release"
else
  test "$(sha256sum "$release" | cut -d' ' -f1)" = "$release_fingerprint"
fi
if test -f "$release"; then
  test ! -e "$backup"
  cp -p -- "$release" "$backup"
  had_release=1
fi

deploy_stage=final_pre_switch_check
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$BASE_IMAGE"
test "$(docker image inspect -f '{{.Id}}' "$BASE_IMAGE")" = "$BASE_IMAGE"
test "$(docker image inspect -f '{{.Id}}' "$recovery_tag")" = "$BASE_IMAGE"
test "$(docker inspect -f '{{.State.Status}}' optimus-backend)" = running
test "$(docker inspect -f '{{.State.OOMKilled}}' optimus-backend)" = false
test "$(compose_fingerprint "$compose")" = "$compose_hash"
if [[ -n "$canary_hash" ]]; then test "$(compose_fingerprint "$ml_canary")" = "$canary_hash"; fi
compose_files "$original_release"
docker compose "${compose_args[@]}" config --format json > "$scratch/live-before.json"
cmp -s "$scratch/before.json" "$scratch/live-before.json"
test "$(env_fingerprint optimus-backend)" = "$baseline_env"
test "$(mount_fingerprint optimus-backend)" = "$baseline_mounts"
compose_files "$staging"
docker compose "${compose_args[@]}" config --format json > "$scratch/live-after.json"
cmp -s "$scratch/after.json" "$scratch/live-after.json"
compose_files "$original_release"
test "$(docker compose "${compose_args[@]}" ps -q postgres)" = "$postgres_id"
test "$(docker inspect -f '{{.State.Health.Status}}' "$postgres_id")" = healthy

deploy_stage=switch_backend
switched=1
mv -f -- "$staging" "$release"
compose_files "$release"
docker compose "${compose_args[@]}" up -d --no-deps --no-build --force-recreate backend
deploy_stage=verify_backend
test "$(docker inspect -f '{{.Image}}' optimus-backend)" = "$candidate_id"
test "$(env_fingerprint optimus-backend)" = "$baseline_env"
if [[ "$sensor_mount_approved" == true && "$sensor_mount_before" == absent ]]; then
  docker inspect -f '{{json .Mounts}}' optimus-backend > "$scratch/mounts-after.json"
  python3 "$sensor_guard" live "$scratch/mounts-before.json" "$scratch/mounts-after.json" true
else
  test "$(mount_fingerprint optimus-backend)" = "$baseline_mounts"
fi
docker inspect -f '{{json .HostConfig.Ulimits}}' optimus-backend | python3 -c 'import json,sys; u=json.load(sys.stdin); core=[x for x in u if x.get("Name")=="core"]; assert len(core)==1 and core[0]["Soft"]==0 and core[0]["Hard"]==0'
test "$(docker compose "${compose_args[@]}" ps -q postgres)" = "$postgres_id"
test "$(docker inspect -f '{{.State.Health.Status}}' "$postgres_id")" = healthy
deploy_stage=post_deploy_readiness
for attempt in {1..12}; do
  if test "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:3000/)" = 200 &&
     curl -fsS -o /dev/null --max-time 5 https://go.optimuspromo.com.br/; then
    break
  fi
  test "$attempt" -lt 12
  sleep 3
done
deploy_stage=post_deploy_operational_observation
started_at="$(docker inspect -f '{{.State.StartedAt}}' optimus-backend)"
docker logs --since "$started_at" optimus-backend > "$scratch/post-deploy.log" 2>&1
count_log() { grep -Ec "$1" "$scratch/post-deploy.log" || true; }
session_connected="$(count_log '\[WHATSAPP\] WHATSAPP CONECTADO')"
session_qr="$(count_log 'QR RECEBIDO|needs.?qr|precisa.?qr')"
rio_activity="$(count_log '\[EXECUTOR')"
pool_errors="$(count_log 'Cannot use a pool after calling end on the pool')"
programadas_errors="$(count_log 'MENSAGEIRO-V3-SCHEDULER-ERRO|MENSAGEIRO-PROGRAMACAO-SCHEDULER-ERRO')"
teleradar_errors="$(count_log 'TELERADAR[^]]*ERRO|TELERADAR[^]]*ERROR')"
test "$session_qr" -eq 0
test "$pool_errors" -eq 0
test "$programadas_errors" -eq 0
test "$teleradar_errors" -eq 0
sessions_status=BLOCKED_NO_ACTIVITY
rio_status=BLOCKED_NO_ACTIVITY
test "$session_connected" -eq 0 || sessions_status=PASS
test "$rio_activity" -eq 0 || rio_status=PASS
printf 'guardian_health backend=PASS postgres=PASS http=PASS sessions=%s rio=%s programadas=PASS_NO_ERRORS persistence=PASS mounts=PASS\n' "$sessions_status" "$rio_status"
echo "Published source=$SOURCE_SHA image=$candidate_id rollback=$BASE_IMAGE"
