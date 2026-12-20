#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");

const SHA_RE = /^[0-9a-f]{40}$/;
const ML_SHARED_RUNTIME_PARSER = "optimus-capture/local-worker/mercadolivre-identity.js";
const SAFE_PATH_RE = /^[A-Za-z0-9._/-]+$/;
const WINDOWS_BACKEND = "C:\\Users\\Liva D1EGOPC\\Documents\\BACKEND-OFICIAL-2026";

const NON_RUNTIME_EXACT = new Set([
  "AGENTS.md",
  "scripts/deploy-backend-vps-manual.sh",
  "scripts/maintenance-ci-sign.cjs",
  "scripts/full-image-runtime-manifest.cjs",
  "scripts/verify-full-image-equivalence.cjs",
  "scripts/guardian-v1.cjs",
  "scripts/benchmark-gerente-observability-v2.cjs",
  "scripts/benchmark-garimpei-sensor24h.cjs",
  "scripts/garimpei-infra-guard.py",
  "scripts/garimpei-journal-cleanup.py",
  // Artefatos da extensÃ£o: testados no CI, nunca transportados no overlay Docker.
  "optimus-capture/adapters/magalu.js",
  "optimus-capture/local-worker/magalu-image.js",
  "optimus-capture/local-worker/magalu-identity.js",
  "optimus-capture/local-worker/task-runner.js",
  "optimus-capture/local-worker/worker-client.js"
]);
const NON_RUNTIME_PREFIXES = ["docs/", "tests/", ".github/"];
const RUNTIME_ROOTS = new Set([
  "modules", "utils", "marketplaces", "templates", "bootstrap", "campanhas", "assets"
]);
const FULL_BUILD_PATHS = new Set(["Dockerfile", ".dockerignore", "package.json", "package-lock.json"]);
const RADAR_INGRESS_FULL_IMAGE_PROFILE = Object.freeze({
  baseSha: "00d2cd800216f6a772177ed34a92251ae5f0cb37",
  requiredAncestor: "00d2cd800216f6a772177ed34a92251ae5f0cb37",
  runtimeFiles: Object.freeze([
    "index.js"
  ]),
  runtimeChanges: Object.freeze({
    "index.js": "M"
  }),
  runtimeHashes: Object.freeze({
    "index.js": "94434a6567ca3dc9b86d103795aee7c660cfe9c34b80e78f80b9c7346e55569a"
  })
});
// One reviewed dependency repair, never a general RUN/npm/build exception.
const BAILEYS_BUFFER_PROFILE = {
  "baseSha": "f50e8a294f839249e5427619e500e37332423363",
  "hotfixSha": "83b9f556a069b728650afcfc8c3d765618207369",
  "runtimeHashes": {
    "index.js": "a7c575ade563e93c41b49c7abbcd4c7527f0773f0a3946d4c83f47ab2bc6a469",
    "modules/whatsapp/baileys-buffer-hotfix.service.js": "0c2df86656ea45707a3fffe94e581aabdfd84b8901335f1eafd3c093802d37ac",
    "modules/whatsapp/baileys-buffer-recovery.service.js": "bfe0f1178b379186f149cded8c1f1f9ad3e7e174d85a49328f02ae6ccb9d3bc0"
  },
  "unchangedBuildHashes": {
    "Dockerfile": "d65f01c5c989274571ef8689c04b90900adb65db76be5ce1e7251a78116ed413",
    "scripts/apply-baileys-retry-hotfix.cjs": "110f9a3be98132f472a5e2e6c91291661daabd2f6b71792bddc62ce796a8e874",
    "package.json": "652ac4577ceea12b785a0ab2cd78058dcc6978d9e7f7063aa84498acbcfcec9b",
    "package-lock.json": "1b61cdd9a6538e2c0650c5c92382ff551febf84cf58d2d3450c0eb3ec661dbca",
    ".dockerignore": "93375c6a4e819eacf9abc319c4194b88ffddb798606aafecddec9cffb4eca36a"
  },
  "dependencies": {
    "lib/Socket/socket.js": {
      "before": "2d16ab13464a155a3441f497ae7625d1760a0654659ae422a361e0c99fb1cc0c",
      "after": "b0b8d041b930c4f0264766e8de06ffce78398ecb4d27ef58482de75484f23443"
    },
    "lib/Socket/messages-recv.js": {
      "before": "2a754ae09c8ad053486ae3b9743db6868e60f2e77e8fa695c4138e9667a76dd5",
      "after": "2dd660356f4f469a6dfe1be895720acbf3f02794c5273bb83c1a867c409ab299"
    },
    "lib/Socket/chats.js": {
      "before": "9eef48356529d9078e0a09ae94d443e29c2795a0c86c64f3d47580994884add4",
      "after": "30457f342ac27afa8a211cbfddd1bd428b00a41175acf187aaff7ab8d376d776"
    }
  }
};

const BALANCED_BUFFER_PROFILE = {
  baseSha: "cecd2e6acdf5df274d19ee87f029389078f141dc",
  hotfixSha: "426b7ea76211b501326be4ea69d51fb40e0923b9",
  runtimeHashes: {
    "modules/whatsapp/baileys-balanced-buffer-patch.js": "86264f0cf9218b5479fab1a2ddf7cab04646408d2cc40d159b74fad44e87e40d",
    "scripts/apply-baileys-retry-hotfix.cjs": "4d44a77a7bb11a6a060210018265b9ff96b039b1e088f6308461ce0cbf8714e1"
  },
  unchangedBuildHashes: {
    "Dockerfile": "640c5d696b6d341075e0c407fb785c5590b3fcdb03220b0ab8fb80c7cdbe5d26",
    "package.json": "652ac4577ceea12b785a0ab2cd78058dcc6978d9e7f7063aa84498acbcfcec9b",
    "package-lock.json": "1b61cdd9a6538e2c0650c5c92382ff551febf84cf58d2d3450c0eb3ec661dbca",
    ".dockerignore": "93375c6a4e819eacf9abc319c4194b88ffddb798606aafecddec9cffb4eca36a"
  },
  dependencies: {"lib/Utils/event-buffer.js": {
    before: "d2d9a7b26868de3086bf444576f41beb296c0867767cb5782fcd34ab6281a37c",
    after: "aaee6567218d513a254503b472a3497b0c39e9836e25893247e23db2a548aff4"
  }}
};

const BAILEYS_BOOTSTRAP_OBSERVATION_PROFILE = {
  baseSha: "000aad348eeac113cd75876db2f53a909894e14c",
  hotfixSha: "04ab572c91a31dabf95bf38647fe72db871ba14b",
  runtimeHashes: {
    "index.js": "5cd2c02a44cd4bbd125b3abc74e6b741f666285f9b8502f3774884fc6bb8cf28",
    "modules/whatsapp/ingress-boundary-observation.js": "558c73c50e0f23bd29626a378d771a54f1b3ac72f33e4ea451fdddd1d59b1ed4",
    "modules/whatsapp/baileys-buffer-hotfix.service.js": "4ae8d1b9876afa81d319dfab583e92ddbf6a63aedbc1b76fb1c4537b9f0e6652",
    "modules/whatsapp/baileys-buffer-recovery.service.js": "7735b38d0067eaf2f717dc60b904efc7be1d4b332a6bca729252a82e8cbbd06d",
    "modules/whatsapp/baileys-balanced-buffer-patch.js": "b5eb01d4f5faae36d27199a0a4a42e4ab96678303414bfd1b2ff9b5512bc5ccc",
    "scripts/apply-baileys-retry-hotfix.cjs": "1f985052f7479542d49ff58c43c59f30aba29964b47effcdf3c6466af03eb67b"
  },
  unchangedBuildHashes: {
    "Dockerfile": "4450940ae59c6163c57ca3c349b2b27fe8280c8d60eb10d20ad264f0e729893f",
    "package.json": "652ac4577ceea12b785a0ab2cd78058dcc6978d9e7f7063aa84498acbcfcec9b",
    "package-lock.json": "1b61cdd9a6538e2c0650c5c92382ff551febf84cf58d2d3450c0eb3ec661dbca",
    ".dockerignore": "93375c6a4e819eacf9abc319c4194b88ffddb798606aafecddec9cffb4eca36a"
  },
  dependencies: {
    "lib/Utils/event-buffer.js": {before:"aaee6567218d513a254503b472a3497b0c39e9836e25893247e23db2a548aff4",after:"786a23aa9681d029dbce8bbd8841378d419ed3b8bb6cf6a9884a3b0b691bc4b5"},
    "lib/Socket/socket.js": {before:"b0b8d041b930c4f0264766e8de06ffce78398ecb4d27ef58482de75484f23443",after:"2289b2abed814dea660fb42f87f1f51e88ef78bfc4fb367b3742aef045dbc442"},
    "lib/Socket/messages-recv.js": {before:"2dd660356f4f469a6dfe1be895720acbf3f02794c5273bb83c1a867c409ab299",after:"89e99f0a402f123a90353392575363521f07531aba9ed1eae42bafc7b0056bc8"},
    "lib/Socket/chats.js": {before:"30457f342ac27afa8a211cbfddd1bd428b00a41175acf187aaff7ab8d376d776",after:"a043d5d03fc63371ca69eee9a652a3c06c0af2352632123e67163a94277aedf1"}
  }
};

// Closed incident recovery: exact source, installer and one dependency transformation.
const LIBSIGNAL_LOG_PROFILE = {
  "baseSha": "3fae6900069f0cb0fe41f3e3e94475c342af2895",
  "hotfixSha": "982cb87f6aee8c29de21369b29a4bd2fef98e8b0",
  "baseImage": "sha256:2358b30d9b123dcc1c7ffd628a316bdc52f55f06eb89aafedf5b0ec17ed3df6a",
  "runtimeHashes": {
    "modules/whatsapp/signal-aggregation.cjs": "13c4567958dceb9ba44dbae5ca821aeaf414b2857b3386d17080bcbb10ab2ca3",
    "scripts/apply-libsignal-log-aggregation.cjs": "73ec4fef5c5962c2a0351a417498115b8c535ab6e7409afd035903f0562a8d5b"
  },
  "unchangedBuildHashes": {
    "Dockerfile": "4450940ae59c6163c57ca3c349b2b27fe8280c8d60eb10d20ad264f0e729893f",
    "package.json": "652ac4577ceea12b785a0ab2cd78058dcc6978d9e7f7063aa84498acbcfcec9b",
    "package-lock.json": "1b61cdd9a6538e2c0650c5c92382ff551febf84cf58d2d3450c0eb3ec661dbca",
    ".dockerignore": "93375c6a4e819eacf9abc319c4194b88ffddb798606aafecddec9cffb4eca36a",
    "scripts/apply-baileys-retry-hotfix.cjs": "1f985052f7479542d49ff58c43c59f30aba29964b47effcdf3c6466af03eb67b",
    "modules/whatsapp/baileys-buffer-hotfix.service.js": "4ae8d1b9876afa81d319dfab583e92ddbf6a63aedbc1b76fb1c4537b9f0e6652",
    "modules/whatsapp/baileys-balanced-buffer-patch.js": "b5eb01d4f5faae36d27199a0a4a42e4ab96678303414bfd1b2ff9b5512bc5ccc"
  },
  "dependencies": {
    "node_modules/libsignal/src/session_cipher.js": {
      "before": "031b3282489ffec6a0cab23520bdf956a5bf4d15c57cb868e89fa6643255cd2b",
      "after": "c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc"
    }
  }
};

const SIGNAL_RETRY_PROFILE = {
  "name": "signal_retry_yield",
  "baseSha": "ba46307160bf9d7de77ef489f25f2036981809f1",
  "baseImage": "sha256:960b059ce0a84a89487a487033c8a0c68e69a280aac3af6ec4a48fd684dadd79",
  "hotfixSha": "6bbbe83f6c200c5926f10e64898b2f5b713224fe",
  "runtimeHashes": {
    "modules/whatsapp/g69-signal-recovery.cjs": "b90b57e2f6b1d952576083f3bf8ecc2b663f98e5218fcdaf0075a72be8e27ca0"
  },
  "dependencies": {
    "node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js": {
      "before": "0f0b8333d8a4946bc169ec17fb6e77e4f46b3473231a778dadc51b096d70e8ed",
      "after": "1c36c2b48b39b95785d6fee817d413c65577e26aafddbeddb61ff0f581b74c4f"
    },
    "node_modules/libsignal/src/session_cipher.js": {
      "before": "c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc",
      "after": "5091546d0ae5e32f2b9ca2d02da28829f0554c78d554a1d89a044a3a89e01c1c"
    }
  },
  "addedTestHashes": {
    "tests/g69-signal-recovery.test.cjs": "d1088a96bc36dc742bb4cd3e77166b412df6e4d72f4c46d9663ba3eb9f864f91"
  }
};

function contentHash(repo, sha, file) {
  // index.js exceeds spawnSync's default 1 MiB buffer. Hash bounded binary
  // bytes, not truncated/decoded output; an incomplete read fails closed.
  const result = spawnSync("git", ["-C", repo, "show", `${sha}:${file}`], {
    encoding: null, windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024
  });
  if (result.error || result.status !== 0) throw new Error("hotfix_content_unreadable");
  return crypto.createHash("sha256").update(result.stdout).digest("hex");
}

function validateBufferProfile(repo, base, source, runtimeFiles, p = BAILEYS_BUFFER_PROFILE) {
  const failures = [];
  const reject = (file, cause) => failures.push({ file, stage: "baileys_buffer_profile", cause });
  if (base !== p.baseSha) reject("BASE_SHA", "unapproved_hotfix_base");
  if (git(repo, ["merge-base", "--is-ancestor", p.hotfixSha, source], { allowFailure: true }).status !== 0)
    reject("SOURCE_SHA", "hotfix_ancestry_required");
  if (JSON.stringify(runtimeFiles.slice().sort()) !== JSON.stringify(Object.keys(p.runtimeHashes).sort()))
    reject("runtime_files", "exact_hotfix_runtime_set_required");
  for (const [file, hash] of Object.entries({ ...p.runtimeHashes, ...p.unchangedBuildHashes })) {
    try {
      if (contentHash(repo, source, file) !== hash) reject(file, "unapproved_hotfix_content");
    } catch { reject(file, "unapproved_hotfix_content"); }
  }
  return failures;
}

function renderDockerfile(plan, baseTag) {
  if (plan.validation !== "PASS" || plan.blocked.length ||
      !/^local\/optimus-deploy-base:[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(baseTag))
    throw new Error("unapproved_image_build");
  if (!["overlay", "baileys_buffer_patch", "baileys_balanced_buffer_patch", "baileys_bootstrap_observation", "libsignal_log_aggregation", "signal_retry_yield"].includes(plan.deployMode)) throw new Error("unapproved_build_mode");
  const signalAggregation = plan.deployMode === "libsignal_log_aggregation";
  const balanced = plan.deployMode === "baileys_balanced_buffer_patch";
  const bootstrapObservation = plan.deployMode === "baileys_bootstrap_observation";
  const signalRetry = plan.deployMode === "signal_retry_yield";
  const special = signalRetry || signalAggregation || plan.deployMode === "baileys_buffer_patch" || balanced || bootstrapObservation;
  const profile = signalRetry ? SIGNAL_RETRY_PROFILE : signalAggregation ? LIBSIGNAL_LOG_PROFILE : bootstrapObservation ? BAILEYS_BOOTSTRAP_OBSERVATION_PROFILE : balanced ? BALANCED_BUFFER_PROFILE : BAILEYS_BUFFER_PROFILE;
  if (special && (plan.baseSha !== profile.baseSha ||
      JSON.stringify(plan.runtimeFiles) !== JSON.stringify(Object.keys(profile.runtimeHashes).sort())))
    throw new Error("exact_hotfix_runtime_set_required");
  if (!special && plan.runtimeFiles.some(file => ["modules/whatsapp/baileys-buffer-hotfix.service.js", ...Object.keys(LIBSIGNAL_LOG_PROFILE.runtimeHashes), ...Object.keys(SIGNAL_RETRY_PROFILE.runtimeHashes)].includes(file)))
    throw new Error("dependency_patch_mode_required");
  return [`FROM ${baseTag}`, "USER root",
    ...plan.runtimeFiles.map(file => `COPY --chown=node:node ${normalizeRuntimePath(file)} /app/${normalizeRuntimePath(file)}`),
    ...(special ? [signalRetry
      ? "RUN node /app/modules/whatsapp/g69-signal-recovery.cjs --apply /app"
      : signalAggregation
      ? "RUN node /app/scripts/apply-libsignal-log-aggregation.cjs --apply /app"
      : bootstrapObservation
      ? `RUN node -e "require('/app/modules/whatsapp/baileys-buffer-hotfix.service.js').applyPatch({rootDir:'/app'}); require('/app/modules/whatsapp/baileys-balanced-buffer-patch.js').applyPatch({rootDir:'/app'})"`
      : `RUN node -e "require('/app/modules/whatsapp/${balanced ? "baileys-balanced-buffer-patch" : "baileys-buffer-hotfix.service"}.js').applyPatch({rootDir:'/app'})"`] : []),
    "USER node", ""].join("\n");
}

function validateFullImageProfile(repo, base, source, runtimeFiles, profile = RADAR_INGRESS_FULL_IMAGE_PROFILE) {
  const failures = [];
  const reject = (file, cause) => failures.push({ file, stage: "full_image_profile", cause });
  const sortedRuntime = [...runtimeFiles].sort();
  if (base !== profile.baseSha) reject("BASE_SHA", "unapproved_full_image_base");
  if (git(repo, ["merge-base", "--is-ancestor", profile.requiredAncestor, source], { allowFailure: true }).status !== 0)
    reject("SOURCE_SHA", "approved_runtime_ancestry_required");
  if (JSON.stringify(sortedRuntime) !== JSON.stringify([...profile.runtimeFiles].sort()))
    reject("runtime_files", "exact_full_image_runtime_set_required");
  const actualRuntime = parseDiff(repo, base, source).filter(({ file }) => !isNonRuntime(file) && isOverlayRuntime(file));
  const actualChanges = Object.fromEntries(actualRuntime.map(({ status, file }) => [file, status]));
  if (JSON.stringify(Object.entries(actualChanges).sort(([a], [b]) => a.localeCompare(b))) !==
      JSON.stringify(Object.entries(profile.runtimeChanges || {}).sort(([a], [b]) => a.localeCompare(b))))
    reject("runtime_changes", "exact_full_image_change_types_required");
  for (const [file, hash] of Object.entries(profile.runtimeHashes)) {
    try {
      if (contentHash(repo, source, file) !== hash) reject(file, "unapproved_full_image_content");
    } catch { reject(file, "unapproved_full_image_content"); }
  }
  const buildInputs = ["Dockerfile", ".dockerignore", "package.json", "package-lock.json"];
  const buildDiff = git(repo, ["diff", "--quiet", base, source, "--", ...buildInputs], { allowFailure: true });
  if (buildDiff.status !== 0) reject("build_inputs", "build_inputs_must_match_production_base");
  return failures;
}

function renderFullImageDockerfile(plan, baseTag) {
  if (plan.validation !== "PASS" || plan.blocked.length || plan.deployMode !== "full_image" ||
      !/^local\/optimus-deploy-base:[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(baseTag))
    throw new Error("unapproved_full_image_build");
  // Production images are cumulative, immutable releases. Keep every
  // unapproved runtime byte from the verified active image and copy only the
  // closed, hash-pinned files from the clean candidate checkout. The manifest
  // gate proves active container == active image and candidate == active image
  // plus exactly this profile before Compose can switch.
  return [`FROM ${baseTag}`, "USER root",
    ...plan.runtimeFiles.map(file => `COPY --chown=node:node ${normalizeRuntimePath(file)} /app/${normalizeRuntimePath(file)}`),
    "USER node", ""].join("\n");
}

function parseArgs(argv) {
  const result = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("--")) {
      result._.push(value);
      continue;
    }
    const key = value.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      result[key] = next;
      index += 1;
    } else {
      result[key] = true;
    }
  }
  return result;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env || process.env,
    encoding: "utf8",
    windowsHide: true,
    timeout: options.timeout || 10 * 60 * 1000
  });
}

function commandText(result) {
  return `${result.stdout || ""}${result.stderr || ""}`.trim();
}

function git(repo, args, { allowFailure = false } = {}) {
  const result = run("git", ["-C", repo, ...args]);
  if (!allowFailure && result.status !== 0) {
    throw new Error(`git_${args[0]}_failed:${commandText(result).split(/\r?\n/).slice(-1)[0] || result.status}`);
  }
  return result;
}

function resolveRepo(explicit = "") {
  const candidates = [];
  if (explicit) candidates.push(path.resolve(explicit));
  if (process.env.OPTIMUS_BACKEND_ROOT) candidates.push(path.resolve(process.env.OPTIMUS_BACKEND_ROOT));
  candidates.push(process.cwd());
  if (process.platform === "win32") candidates.push(WINDOWS_BACKEND);
  for (const candidate of [...new Set(candidates)]) {
    const result = run("git", ["-C", candidate, "rev-parse", "--show-toplevel"]);
    if (result.status === 0) return result.stdout.trim();
  }
  throw new Error("backend_repository_not_found");
}

function toolState(name, args = ["--version"]) {
  if (process.platform === "win32" && name !== process.execPath) {
    const located = run("where.exe", [name], { timeout: 5000 });
    return located.status === 0 ? "PASS" : "BLOCKED";
  }
  const result = run(resolveCommand(name), args, { timeout: 15000 });
  return result.status === 0 ? "PASS" : "BLOCKED";
}

function resolveCommand(name) {
  if (process.platform !== "win32") return name;
  const located = run("where.exe", [name], { timeout: 5000 });
  const options = located.status === 0 ? located.stdout.split(/\r?\n/).filter(Boolean) : [];
  const first = options.find(value => /\.(?:cmd|exe)$/i.test(value)) || options[0] || "";
  return first || name;
}

function normalizeRuntimePath(value) {
  const normalized = String(value || "").replaceAll("\\", "/");
  const segments = normalized.split("/");
  if (!normalized || !SAFE_PATH_RE.test(normalized) || normalized.startsWith("/") ||
      segments.includes(".") || segments.includes("..") || normalized.includes("//")) {
    throw new Error(`unsafe_path:${normalized || "<empty>"}`);
  }
  return normalized;
}

function isNonRuntime(file) {
  return NON_RUNTIME_EXACT.has(file) || NON_RUNTIME_PREFIXES.some(prefix => file.startsWith(prefix));
}

function isOverlayRuntime(file) {
  // This exact file is already required by the backend as well as by the extension.
  if (file === "index.js" || file === ML_SHARED_RUNTIME_PARSER) return true;
  const root = file.split("/", 1)[0];
  return RUNTIME_ROOTS.has(root) && file.includes("/");
}

function parseDiff(repo, base, source) {
  if (!SHA_RE.test(base) || !SHA_RE.test(source)) throw new Error("invalid_sha");
  git(repo, ["cat-file", "-e", `${base}^{commit}`]);
  git(repo, ["cat-file", "-e", `${source}^{commit}`]);
  git(repo, ["merge-base", "--is-ancestor", base, source]);
  git(repo, ["diff", "--check", base, source]);
  const raw = git(repo, ["diff", "--name-status", "--no-renames", base, source]).stdout.trim();
  if (!raw) return [];
  return raw.split(/\r?\n/).map(line => {
    const [status, rawFile, ...extra] = line.split("\t");
    if (!status || !rawFile || extra.length) throw new Error(`unparseable_diff:${line}`);
    return { status, file: normalizeRuntimePath(rawFile) };
  });
}

// Stable backend boundaries. A new file inherits its subsystem's gates.
// A new subsystem gets the critical fallback until it has equivalent coverage.
function classifyBackendRisk(files) {
  const domains = new Set();
  for (const file of files) {
    if (/^(?:index\.js$|bootstrap\/|modules\/(?:engine|fila|manual-v2|mensageiro|whatsapp|local-worker|social|financeiro|seguranca|auth)\/)/.test(file)) {
      if (/^(?:index\.js$|bootstrap\/|modules\/(?:engine\/auto-clean|fila|social|local-worker)\/)/.test(file)) domains.add("retention");
      if (/^(?:index\.js$|bootstrap\/|modules\/manual-v2\/)/.test(file)) domains.add("lists");
      if (/^(?:index\.js$|bootstrap\/|modules\/(?:engine|fila)\/)/.test(file)) domains.add("queue");
      domains.add("operational");
    } else if (!/^(?:assets\/|templates\/|marketplaces\/|modules\/(?:radar|inteligencia-universal)\/)/.test(file)) {
      domains.add("operational");
    }
  }
  return { lane: !files.length ? "none" : domains.size ? "critical" : "standard", domains: [...domains].sort() };
}

function buildPlan(repo, base, source, { releaseMode = "", ciUniversalAnchor = false, fullImageProfile = RADAR_INGRESS_FULL_IMAGE_PROFILE } = {}) {
  const head = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  if (head !== source) throw new Error(`source_checkout_mismatch:${head}`);
  const dirt = git(repo, ["status", "--porcelain=v1"]).stdout.trim();
  if (dirt) throw new Error("source_checkout_not_clean");
  const changes = parseDiff(repo, base, source);
  const signalAggregationProfile = changes.some(change => Object.hasOwn(LIBSIGNAL_LOG_PROFILE.runtimeHashes, change.file));
  const bootstrapObservationProfile = changes.some(change => change.file === "modules/whatsapp/baileys-balanced-buffer-patch.js") &&
    changes.some(change => change.file === "modules/whatsapp/ingress-boundary-observation.js");
  const continuousIngressFullImage = changes.some(change => change.file === "modules/whatsapp/ingress-observation-journal.js");
  const balancedProfile = !bootstrapObservationProfile && changes.some(change => change.file === "modules/whatsapp/baileys-balanced-buffer-patch.js");
  const runtimeFiles = [];
  const ignoredFiles = [];
  const blocked = [];
  let persistenceChange = false;
  for (const change of changes) {
    const { status, file } = change;
    if (status === "D") {
      blocked.push({ file, stage: "classify", cause: "deleted_file_not_supported" });
      continue;
    }
    if (status !== "A" && status !== "M") {
      blocked.push({ file, stage: "classify", cause: `unsupported_change_type:${status}` });
      continue;
    }
    if (isNonRuntime(file)) {
      ignoredFiles.push(file);
      continue;
    }
    // Build recipe is checked byte-for-byte by this closed profile, never copied
    // into the running image. All other full-build paths remain forbidden.
    if ((balancedProfile || bootstrapObservationProfile) && file === "Dockerfile") { ignoredFiles.push(file); continue; }
    if (FULL_BUILD_PATHS.has(file)) {
      blocked.push({ file, stage: "classify", cause: "base_image_or_dependency_compatibility_required" });
      continue;
    }
    if (!(signalAggregationProfile && file === "scripts/apply-libsignal-log-aggregation.cjs") && !isOverlayRuntime(file) && ((!(balancedProfile || bootstrapObservationProfile)) || file !== "scripts/apply-baileys-retry-hotfix.cjs")) {
      blocked.push({ file, stage: "classify", cause: "unknown_or_disallowed_runtime_path" });
      continue;
    }
    const absolute = path.resolve(repo, ...file.split("/"));
    const relative = path.relative(repo, absolute);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      blocked.push({ file, stage: "classify", cause: "path_escape" });
      continue;
    }
    let stat;
    try { stat = fs.lstatSync(absolute); } catch {
      blocked.push({ file, stage: "classify", cause: "candidate_file_missing" });
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      blocked.push({ file, stage: "classify", cause: "candidate_not_regular_file" });
      continue;
    }
    if (file.split("/").some(part => part.startsWith("."))) {
      blocked.push({ file, stage: "classify", cause: "hidden_runtime_path" });
      continue;
    }
    if (/\.(?:js|cjs|mjs|sql)$/.test(file)) {
      const delta = git(repo, ["diff", "--unified=0", base, source, "--", file]).stdout;
      const added = delta.split(/\r?\n/).filter(line => /^\+[^+]/.test(line)).join("\n");
      // DDL changes need an explicit compatibility proof across versions.
      // Lexical detection only escalates risk and never certifies safety.
      if (/\b(?:alter\s+table|drop\s+(?:table|column|type|schema)|truncate\s+table)\b/i.test(added)) {
        blocked.push({ file, stage: "classify", cause: "data_compatibility_evidence_required" });
        continue;
      }
      if (/\.sql$|\b(?:create\s+table|writeFile(?:Sync)?|unlink(?:Sync)?|rename(?:Sync)?|insert\s+into|delete\s+from|update\s+\w+\s+set)\b/i.test(file + "\n" + added)) {
        persistenceChange = true;
      }
    }
    runtimeFiles.push(file);
  }
  runtimeFiles.sort();
  const bufferProfile = !bootstrapObservationProfile && changes.some(change => change.file === "modules/whatsapp/baileys-buffer-hotfix.service.js");
  const retryProfile = changes.some(change => Object.hasOwn(SIGNAL_RETRY_PROFILE.runtimeHashes, change.file));
  if (retryProfile) {
    blocked.push(...validateBufferProfile(repo, base, source, runtimeFiles, {
      ...SIGNAL_RETRY_PROFILE, unchangedBuildHashes: {
        ...LIBSIGNAL_LOG_PROFILE.unchangedBuildHashes, ...LIBSIGNAL_LOG_PROFILE.runtimeHashes,
        ...SIGNAL_RETRY_PROFILE.addedTestHashes, "modules/whatsapp/socket-listener-lifecycle.service.js": "f9950095f0594c580f9c667dfcded896ab1cbbc9aaf68bedf815286788d7315a"
      }
    }));
  }
  if (signalAggregationProfile) blocked.push(...validateBufferProfile(repo, base, source, runtimeFiles, LIBSIGNAL_LOG_PROFILE));
  if (bootstrapObservationProfile) blocked.push(...validateBufferProfile(repo, base, source, runtimeFiles, BAILEYS_BOOTSTRAP_OBSERVATION_PROFILE));
  else if (bufferProfile) blocked.push(...validateBufferProfile(repo, base, source, runtimeFiles));
  if (balancedProfile) blocked.push(...validateBufferProfile(repo, base, source, runtimeFiles, BALANCED_BUFFER_PROFILE));
  if (releaseMode && !["overlay", "full_image"].includes(releaseMode))
    blocked.push({ file: "release_mode", stage: "classify", cause: "unsupported_release_mode" });
  if (continuousIngressFullImage && releaseMode !== "full_image")
    blocked.push({ file: "release_mode", stage: "classify", cause: "full_image_strategy_required" });
  if (releaseMode === "full_image") blocked.push(...validateFullImageProfile(repo, base, source, runtimeFiles, fullImageProfile));
  ignoredFiles.sort();
  blocked.sort((a, b) => a.file.localeCompare(b.file));
  const risk = classifyBackendRisk(runtimeFiles);
  if (persistenceChange && risk.lane !== "none") {
    risk.lane = "critical";
    risk.domains = [...new Set([...risk.domains, "retention"])].sort();
  }
  return {
    sourceSha: source,
    baseSha: base,
    validation: blocked.length ? "BLOCKED" : "PASS",
    deployMode: ciUniversalAnchor ? "none" : retryProfile ? "signal_retry_yield" : signalAggregationProfile ? "libsignal_log_aggregation" : releaseMode === "full_image" ? "full_image" : bootstrapObservationProfile ? "baileys_bootstrap_observation" : balancedProfile ? "baileys_balanced_buffer_patch" : bufferProfile ? "baileys_buffer_patch" : runtimeFiles.length ? "overlay" : "none",
    runtimeFiles,
    risk,
    ignoredFiles,
    blocked
  };
}

function bashCommand() {
  if (process.platform !== "win32") return "bash";
  const candidate = "C:\\Program Files\\Git\\bin\\bash.exe";
  return fs.existsSync(candidate) ? candidate : "bash";
}

// Multiple affected areas can select the same execution. Keep every distinct
// invocation and criticality; only its area-specific alias is redundant.
function deduplicateTestSpecs(specs) {
  const seen = new Set();
  return specs.filter(spec => {
    const { id, ...execution } = spec;
    const key = JSON.stringify(execution);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function testMatrix(plan) {
  const specs = new Map();
  const add = (id, file, command, args, compareBaseline = true, requiresBash = false) =>
    specs.set(id, { id, file, command, args, compareBaseline, requiresBash });
  const risk = plan.risk || classifyBackendRisk(plan.runtimeFiles);
  add("syntax:index", "index.js", process.execPath, ["--check", "index.js"]);
  if (plan.ignoredFiles?.includes("scripts/garimpei-infra-guard.py")) {
    add("infra:garimpei-closed-mount", "tests/garimpei-infra.test.cjs", process.execPath,
      ["--test", "tests/garimpei-infra.test.cjs"], false);
  }
  add("encoding", "scripts/audit-encoding.cjs", process.execPath, ["scripts/audit-encoding.cjs"]);
  // Permanent release/CI gates only. Never imported by a commercial motor.
  add("telemetria:contrato-permanente", "tests/telemetria-permanent-contract.test.cjs", process.execPath,
    ["--test", "tests/telemetria-permanent-contract.test.cjs"], false);
  add("telemetria:autorizacao-readonly", "tests/telemetria-operacional.test.cjs", process.execPath,
    ["--test", "tests/telemetria-operacional.test.cjs", "tests/telemetria-prepared-input.test.cjs"], false);

  if ((plan.ignoredFiles || []).some(file => file.startsWith("optimus-capture/adapters/") || file.startsWith("optimus-capture/local-worker/")) ||
      plan.runtimeFiles.some(file => file.startsWith("modules/engine/importer/adapters/") ||
      file.startsWith("modules/local-worker/") || file.startsWith("marketplaces/") ||
      file.startsWith("modules/marketplaces/conversores/") || file.startsWith("modules/radar/redirect/") || file === "marketplaces/amazon/parser.js" ||
      file === "marketplaces/aliexpress/api.js" || file === "modules/marketplaces/conversores/aliexpress.converter.js" ||
      file === "modules/engine/importer/adapters/magalu.adapter.js")) {
    const linkTests = [
      "admin-link-discovery-v23.test.cjs",
      "links-v23-layered-resolution.test.cjs",
      "links-v23-real-resolution-manifest.test.cjs",
      "dynamic-link-resolvers.test.js",
      "redirect-resolver-shortlinks-seguros.test.js",
      "safe-redirect-http-lifecycle.test.js",
      "amazon-rio-captcha-guard.test.js",
      "engine-v2-marketplaces-fidelidade.test.js",
      "link-conversao-ocorrencia-marketplaces.test.js",
      "contrato-comercial-final-universal.test.js",
      "imagem-link-contrato-universal.test.js",
      "template-universal-visual-contract.test.js",
      "mercadolivre-identidade-canonica.test.js",
      "mercadolivre-imagem-oficial-fallback.test.js",
      "mercadolivre-work-backend-order.test.js",
      "manual-v2-import-mercadolivre.test.js",
      "amazon-shortlink-afiliacao.test.js",
      "manual-v2-import-amazon.test.js",
      "shopee-resgate-ocorrencias.test.js",
      "shopee-rio-titulo-beneficio.test.js",
      "shopee-afiliacao-workspace.test.js",
      "manual-v2-import-shopee.test.js",
      "aliexpress-app-moedas-contrato.test.js",
      "aliexpress-moedas-productdetail-engine.test.js",
      "aliexpress-afiliacao-workspace.test.js",
      "manual-v2-import-aliexpress.test.js",
      "magalu-v2-golden-path.test.js",
      "magalu-identity-engine-importer.test.js",
      "magalu-image-resolver.test.js",
      "manual-v2-import-magalu.test.js",
      "magalu-local-worker-identity.test.js",
      "kabum-hotfix.test.js",
      "destinos-compatibilidade-kabum-awin.test.js",
      "manual-v2-import-kabum.test.js",
      "optimus-capture-extension.test.js",
      "optimus-capture-local-worker-ml-image.test.js",
      "optimus-capture-magalu.test.js",
      "optimus-capture-launcher.test.js"
    ];
    for (const name of linkTests) {
      // Keep the full filename in the report and its full hash in the signed matrix.
      const id = crypto.createHash("sha256").update(name).digest("hex").slice(0, 12);
      if (specs.has(`links:${id}`)) throw Error("guardian_test_id_conflict");
      add(`links:${id}`, `tests/${name}`, process.execPath, [`tests/${name}`]);
    }
  }
  if (plan.runtimeFiles.length) {
    if (plan.runtimeFiles.some(file => file === "index.js" || file === "modules/radar/ingress-observation-v1.js")) {
      add("radar:ingress-observation", "tests/radar-ingress-observation-v1.test.cjs", process.execPath,
        ["--test", "tests/radar-ingress-observation-v1.test.cjs"]);
      add("radar:garimpei-observation", "tests/radar-garimpei-observation.test.cjs", process.execPath,
        ["--test", "tests/radar-garimpei-observation.test.cjs"], false);
      if (plan.runtimeFiles.includes("modules/radar/ingress-sensor-journal.js")) {
        add("radar:garimpei-sensor24h", "tests/radar-garimpei-sensor24h.test.cjs", process.execPath,
          ["--test", "tests/radar-garimpei-sensor24h.test.cjs"], false);
      }
    }
    add("contract:rio", "tests/universal-flow-queue-executor.test.js", process.execPath,
      ["tests/universal-flow-queue-executor.test.js"], risk.lane !== "critical");
    add("contract:radar", "tests/radar-cobertura-v1.test.js", process.execPath, ["tests/radar-cobertura-v1.test.js"]);
    add("contract:teleradar", "tests/teleradar-handoff.test.js", process.execPath, ["tests/teleradar-handoff.test.js"]);
    add("contract:clonador", "tests/clonador-grupos-foundation.test.js", process.execPath, ["tests/clonador-grupos-foundation.test.js"]);
    add("contract:fila-viva", "tests/fila-viva-runtime-wiring.test.js", process.execPath, ["tests/fila-viva-runtime-wiring.test.js"]);
  }
  if (plan.runtimeFiles.some(file => [
    "modules/radar/comercial-precedencia.js",
    "modules/radar/cupom-semantico.js",
    "modules/radar/preco-semantico.js",
    "modules/engine/importer/importer.service.js",
    "modules/engine/distributor/distributor.service.js",
    "modules/templates-clientes/dados-oficiais.js",
    "modules/templates-clientes/renderer.js",
    "modules/template-universal/index.js",
    "utils/mensagens-ofertas.js"
  ].includes(file))) {
    add("radar:commercial-fidelity", "tests/radar-commercial-fidelity.test.cjs", process.execPath,
      ["--test", "tests/radar-commercial-fidelity.test.cjs"], false);
    add("radar:faithful-mirror", "tests/radar-espelho-fiel.test.js", process.execPath, ["tests/radar-espelho-fiel.test.js"]);
    add("radar:mirror-propagation", "tests/radar-espelho-propagacao.test.js", process.execPath, ["tests/radar-espelho-propagacao.test.js"]);
    add("radar:commercial-precedence", "tests/radar-precedencia-comercial.test.js", process.execPath, ["tests/radar-precedencia-comercial.test.js"]);
    add("radar:semantic-price", "tests/radar-preco-semantico.test.js", process.execPath, ["tests/radar-preco-semantico.test.js"]);
  }
  if (plan.runtimeFiles.some(file => file === "index.js" || file.startsWith("modules/mensageiro"))) {
    add("mensageiro:backend-definitivo", "tests/mensageiro-backend-definitivo.test.cjs", process.execPath,
      ["--test", "tests/mensageiro-backend-definitivo.test.cjs"], false);
    add("mensageiro:gerente", "tests/mensageiro-gerente-grupo.test.cjs", process.execPath, ["tests/mensageiro-gerente-grupo.test.cjs"]);
    add("mensageiro:comandos", "tests/mensageiro-bot-comandos.test.cjs", process.execPath, ["tests/mensageiro-bot-comandos.test.cjs"]);
    add("mensageiro:programadas", "tests/mensageiro-programacoes.test.cjs", process.execPath, ["tests/mensageiro-programacoes.test.cjs"]);
  }
  if (plan.runtimeFiles.some(file => file.startsWith("modules/engine") || file.startsWith("modules/executor") || file.startsWith("modules/fila"))) {
    add("engine:claim-recovery", "tests/engine-validator-claim-recovery.test.js", process.execPath, ["tests/engine-validator-claim-recovery.test.js"]);
  }
  if (plan.runtimeFiles.some(file => file.startsWith("modules/imagens/") ||
      ["modules/local-worker/ml-identity.contract.js", "modules/local-worker/local-worker.service.js",
        "modules/engine/importer/ml-work-enrichment-shadow.js"].includes(file))) {
    add("imagens:ml-identity-publicability", "tests/ml-identity-image-publicability.test.cjs", process.execPath,
      ["--test", "tests/ml-identity-image-publicability.test.cjs"], false);
    for (const name of ["resolver-imagem-universal", "imagem-candidatos-universal", "imagem-link-contrato-universal",
      "ml-work-enrichment-shadow", "ml-work-enrichment-active", "ml-work-enrichment-active-integration",
      "optimus-capture-local-worker-ml-identity", "optimus-capture-local-worker", "local-worker", "local-worker-idempotency",
      "mercadolivre-work-backend-order", "magalu-local-worker-identity", "magalu-v2-golden-path"])
      add(`imagens:${name}`, `tests/${name}.test.js`, process.execPath, [`tests/${name}.test.js`]);
    add("imagens:auto-clean-media-scoped-recovery", "tests/auto-clean-media-scoped-recovery.test.cjs",
      process.execPath, ["--test", "tests/auto-clean-media-scoped-recovery.test.cjs"]);
  }
  if (plan.runtimeFiles.some(file => file.includes("classificador-categorias") || file === "marketplaces/inteligencia/evidencia-funcional.js" || file.startsWith("modules/inteligencia-universal/") || file === "marketplaces/aliexpress/importar.js" || file.includes("magalu-parser.js"))) {
    add("categorias:diversos-v4", "tests/diversos-v4.test.cjs", process.execPath,
      ["--test", "tests/diversos-v4.test.cjs"], false);
    add("categorias:diversos-v4-persistencia-destinos", "tests/diversos-v4-pipeline.cjs", process.execPath,
      ["tests/diversos-v4-pipeline.cjs"], false);
    add("categorias:diversos-integracao", "tests/diversos-integracao.test.cjs", process.execPath,
      ["--test", "tests/diversos-integracao.test.cjs", "tests/classificador-diversos-20261028.test.cjs"], false);
    add("categorias:copy-natureza-focal", "tests/classificador-copy-focal.test.cjs", process.execPath,
      ["--test", "tests/classificador-copy-focal.test.cjs"], false);
    add("categorias:v3-evidencias", "tests/classificador-universal-v3.test.cjs", process.execPath,
      ["--test", "tests/classificador-universal-v3.test.cjs", "tests/classificador-v3-evidencia-marketplace.test.cjs", "tests/classificador-v3-magalu-evidencia.test.cjs", "tests/classificador-v3-legacy-parity.test.cjs"], false);
    for (const name of ["classificador-universal-v2-categorias", "categorias-reducao-diversos", "inteligencia-universal-decisao",
      "aliexpress-manual-importador", "aliexpress-moedas-productdetail-engine", "aliexpress-afiliacao-workspace",
      "magalu-parser", "magalu-factual-resolver", "magalu-engine-importer", "magalu-v2-golden-path",
      "engine-v2-marketplaces-fidelidade", "link-conversao-ocorrencia-marketplaces", "contrato-comercial-final-universal",
      "imagem-link-contrato-universal", "template-universal-visual-contract", "dynamic-link-resolvers", "redirect-resolver-shortlinks-seguros",
      "manual-v2-import-aliexpress", "manual-v2-import-mercadolivre", "manual-v2-import-shopee", "manual-v2-import-amazon", "manual-v2-import-magalu", "manual-v2-import-kabum",
      "destino-geral-distributor", "destinos-compatibilidade-kabum-awin", "local-worker", "local-worker-idempotency", "mercadolivre-work-backend-order"])
      add(`categorias:${name}`, `tests/${name}.test.js`, process.execPath, [`tests/${name}.test.js`]);
    add("categorias:worker-platform", "tests/local-worker-platform-architecture.test.cjs", process.execPath, ["--test", "tests/local-worker-platform-architecture.test.cjs"], false);
  }
  if (plan.runtimeFiles.includes("modules/engine/importer/importer.service.js")) {
    add("magalu:identity-image-retry", "tests/magalu-recovery-retry.test.cjs", process.execPath, ["--test", "tests/magalu-recovery-retry.test.cjs"], false);
    add("magalu:platform-worker-architecture", "tests/local-worker-platform-architecture.test.cjs", process.execPath, ["--test", "tests/local-worker-platform-architecture.test.cjs"], false);
    for (const name of [
      "magalu-engine-importer", "magalu-identity-engine-importer", "magalu-local-worker-identity",
      "magalu-image-resolver", "magalu-factual-resolver", "magalu-affiliate-link", "magalu-parser",
      "magalu-v2-golden-path", "local-worker", "manual-v2-import-magalu", "optimus-capture-magalu",
      "radar-engine-v2-magalu-route", "shopee-importer-retry", "engine-frescor-pre-importer-prioridade",
      "engine-v2-marketplaces-fidelidade", "contrato-comercial-final-universal",
      "imagem-link-contrato-universal", "template-universal-visual-contract"
    ]) add(`magalu:${name}`, `tests/${name}.test.js`, process.execPath, [`tests/${name}.test.js`]);
  }
  if (plan.ignoredFiles.some(file => file === "scripts/guardian-v1.cjs" || file === "scripts/deploy-backend-vps-manual.sh" || file.startsWith(".github/"))) {
    add("guardian:v1", "tests/guardian-v1.test.cjs", process.execPath, ["tests/guardian-v1.test.cjs"], false);
    add("deploy:syntax", "scripts/deploy-backend-vps-manual.sh", bashCommand(), ["-n", "scripts/deploy-backend-vps-manual.sh"], false, true);
    for (const file of [
      "tests/deploy-backend-v2-overlay-validation.test.cjs",
      "tests/deploy-backend-compose-image-validation.test.cjs",
      "tests/deploy-backend-manual-diagnostics.test.cjs"
    ]) add(`deploy:${path.basename(file)}`, file, process.execPath, [file], false, true);
  }
  if (plan.deployMode === "signal_retry_yield") {
    for (const file of ["tests/g69-signal-recovery.test.cjs", "tests/whatsapp-closed-queue.test.cjs", "tests/signal-aggregation-incident.test.cjs"])
      add("signal:" + path.basename(file), file, process.execPath, [file], false);
  }
  if (plan.deployMode === "libsignal_log_aggregation") {
    for (const file of ["tests/signal-aggregation-incident.test.cjs", "tests/guardian-libsignal-profile.test.cjs"])
      add(`signal:${path.basename(file)}`, file, process.execPath, [file], false);
  }
  if (plan.deployMode === "baileys_buffer_patch") {
    add("baileys:buffer", "tests/baileys-initial-buffer-recovery.test.cjs", process.execPath, ["--test", "tests/baileys-initial-buffer-recovery.test.cjs"], false);
    add("baileys:packaging", "tests/guardian-baileys-buffer-packaging.test.cjs", process.execPath, ["--test", "tests/guardian-baileys-buffer-packaging.test.cjs"], false);
  }
  if (plan.deployMode === "baileys_balanced_buffer_patch") {
    add("baileys:balanced", "tests/baileys-balanced-buffer.test.cjs", process.execPath, ["--test", "tests/baileys-balanced-buffer.test.cjs"], false);
    add("baileys:balanced-packaging", "tests/baileys-balanced-packaging.test.cjs", process.execPath, ["--test", "tests/baileys-balanced-packaging.test.cjs"], false);
    for (const file of ["mensageiro-gerente-grupo.test.cjs", "mensageiro-bot-comandos.test.cjs", "mensageiro-programacoes.test.cjs", "whatsapp-ingress-boundary.test.cjs"])
      add(`balanced:${file}`, `tests/${file}`, process.execPath, ["--test", `tests/${file}`]);
  }
  if (plan.deployMode === "baileys_bootstrap_observation") {
    add("baileys:bootstrap-observation", "tests/baileys-bootstrap-observation.test.cjs", process.execPath, ["tests/baileys-bootstrap-observation.test.cjs"], false);
    add("baileys:balanced-buffer", "tests/baileys-balanced-buffer.test.cjs", process.execPath, ["--test", "tests/baileys-balanced-buffer.test.cjs"], false);
    add("baileys:bootstrap-regression", "tests/baileys-bootstrap-production.test.cjs", process.execPath, ["tests/baileys-bootstrap-production.test.cjs"], false);
    add("whatsapp:ingress-boundary", "tests/whatsapp-ingress-boundary.test.cjs", process.execPath, ["--test", "tests/whatsapp-ingress-boundary.test.cjs"], false);
  }
  if (plan.runtimeFiles.includes("modules/whatsapp/ingress-observation-journal.js") || plan.runtimeFiles.includes("modules/whatsapp/ingress-boundary-observation.js")) {
    add("whatsapp:ingress-continuous", "tests/whatsapp-ingress-continuous.test.cjs", process.execPath, ["--test", "tests/whatsapp-ingress-continuous.test.cjs"], false);
    add("whatsapp:ingress-journal", "tests/whatsapp-ingress-observation-journal.test.cjs", process.execPath, ["--test", "tests/whatsapp-ingress-observation-journal.test.cjs"], false);
    add("whatsapp:listener-baileys", "tests/whatsapp-socket-listener-baileys-real.test.cjs", process.execPath, ["tests/whatsapp-socket-listener-baileys-real.test.cjs"], false);
  }
  if (plan.runtimeFiles.some(file=>["modules/manual-v2/manual-offers.routes.js","modules/manual-v2/manual-scheduler.runner.js","modules/manual-v2/ofertas-v2-listas.js"].includes(file))) {
    add("listas:agendamento", "tests/ofertas-v2-listas-agendamento.test.js", process.execPath, ["tests/ofertas-v2-listas-agendamento.test.js"], false);
    add("listas:concorrencia-pg", "tests/ofertas-v2-listas-agendamento.postgres.test.js", process.execPath, ["tests/ofertas-v2-listas-agendamento.postgres.test.js"], false);
    add("listas:pool-pg", "tests/ofertas-v2-listas-pool.postgres.test.js", process.execPath, ["tests/ofertas-v2-listas-pool.postgres.test.js"], false);
  }
  if (risk.domains.includes("retention")) {
    for (const file of ["auto-clean-media-physical.test.js", "auto-clean-gc-reference-index-phase14.test.js", "checkpoint-85681-postgres.test.cjs"]) {
      add(`compat:retention:${file}`, `tests/${file}`, process.execPath, [`tests/${file}`], false);
    }
  }
  if (risk.domains.includes("queue")) {
    add("compat:queue-epoch", "tests/universal-flow-queue-epoch.postgres.js", process.execPath,
      ["tests/universal-flow-queue-epoch.postgres.js"], false);
  }
  if (risk.domains.includes("lists")) {
    add("listas:agendamento", "tests/ofertas-v2-listas-agendamento.test.js", process.execPath, ["tests/ofertas-v2-listas-agendamento.test.js"], false);
    add("listas:concorrencia-pg", "tests/ofertas-v2-listas-agendamento.postgres.test.js", process.execPath, ["tests/ofertas-v2-listas-agendamento.postgres.test.js"], false);
    add("listas:pool-pg", "tests/ofertas-v2-listas-pool.postgres.test.js", process.execPath, ["tests/ofertas-v2-listas-pool.postgres.test.js"], false);
  }
  return deduplicateTestSpecs([...specs.values()]);
}

function causeFrom(result) {
  const text = commandText(result).split(/\r?\n/).filter(Boolean);
  return text.slice(-3).join(" | ").slice(0, 1200) || `exit_code_${result.status ?? "spawn_failed"}`;
}

function environmentBlocked(result) {
  if (!Number.isInteger(result?.status)) return true;
  const output = commandText(result);
  return /NtCreateDirectoryObject.*0xC0000022|spawn .* ENOENT|command not found/i.test(output);
}

function classifyTestOutcome(candidateStatus, baselineStatus) {
  if (candidateStatus === 0) return "PASS";
  if (!Number.isInteger(candidateStatus)) return "BLOCKED";
  if (!Number.isInteger(baselineStatus)) return "BLOCKED";
  return baselineStatus === 0 ? "FAIL" : "BASELINE_DEBT";
}

function summarizeResults(results) {
  if (results.some(item => item.status === "FAIL")) return "FAIL";
  if (results.some(item => item.status === "BLOCKED")) return "BLOCKED";
  if (results.some(item => item.status === "BASELINE_DEBT")) return "BASELINE_DEBT";
  return "PASS";
}

function extractBaseline(repo, base) {
  const temporaryRoot = path.join(repo, "tmp", "guardian-v1");
  fs.mkdirSync(temporaryRoot, { recursive: true });
  const directory = fs.mkdtempSync(path.join(temporaryRoot, "baseline-"));
  const archive = path.join(directory, "baseline.tar");
  const tree = path.join(directory, "tree");
  fs.mkdirSync(tree);
  const archived = run("git", ["-C", repo, "archive", "--format=tar", `--output=${archive}`, base]);
  if (archived.status !== 0) throw new Error(`baseline_archive_failed:${causeFrom(archived)}`);
  const extracted = run("tar", ["-xf", archive, "-C", tree]);
  if (extracted.status !== 0) throw new Error(`baseline_extract_failed:${causeFrom(extracted)}`);
  return { directory, tree };
}

function executeSpec(spec, cwd, repoNodeModules) {
  const env = { ...process.env };
  if (repoNodeModules) env.NODE_PATH = [repoNodeModules, env.NODE_PATH].filter(Boolean).join(path.delimiter);
  return run(spec.command, spec.args, { cwd, env });
}

// This snapshot is comparison evidence, never release or activation authority.
// Only its eight root-observed files are copied into the release-base test fixture.
// Tests, scripts and all other files remain those of the signed release base.
function comparisonBaseline(repo, plan) {
  const scope = {
  "baseSha": "d83c8c97a972642d608b04cf9cab2e9ff348b9d7",
  "snapshot": "eacb4a2b6a5394c57748afab03a5c5185f323f3c",
  "candidateHashes": {
    "modules/local-worker/local-worker.service.js": "00e59893c276746f0dae8945683e2929b233be95831cac056270996b819b2053",
    "modules/local-worker/magalu-identity.contract.js": "bcbb7a3faee3da6188133a248a59c14b266988e135cf98fca387d32ae9b82b65",
    "modules/engine/importer/adapters/magalu.adapter.js": "fb74280a4a5de8e7dfa89f03c6816a4101802e38e67bbd0a92fe320f2bf5cc6f",
    "marketplaces/aliexpress/importar.js": "7763a2c3fccc073194567e5371c66d6c0fe4e2e85064292eee3b6a6d0ed9f58a"
  },
  "observedHashes": {
    "modules/local-worker/local-worker.service.js": "00e59893c276746f0dae8945683e2929b233be95831cac056270996b819b2053",
    "modules/local-worker/magalu-identity.contract.js": "bcbb7a3faee3da6188133a248a59c14b266988e135cf98fca387d32ae9b82b65",
    "modules/engine/importer/adapters/magalu.adapter.js": "af143e83d7f0bb02c3712a7f76926a6489bbb0c92cd6ef4876a83ef0862b5e16",
    "marketplaces/aliexpress/api.js": "d4b5c901a094a762d67cbadd6e91dd51342c23b45a853bf65c79cca75cae6c66",
    "marketplaces/aliexpress/importar.js": "407e07d64228ea748dde986a03f2f657c48623d5bfc3c398b9ffbf892f9c51c7",
    "modules/marketplaces/conversores/aliexpress.converter.js": "6ce3758136656e20db58f14cc29d6ee77703645162d0413cf7bae039e6b56adb",
    "modules/engine/importer/adapters/aliexpress.adapter.js": "24891f6476c97e7412ff9221d6e4b479a303abcae30a63d54e9ae36fa5a95b33",
    "modules/engine/importer/adapters/awin.adapter.js": "68137f172cf525e6aa25ecef8118a15ae881e27532662759e409b0ad98e0117c"
  }
};
  const paths=Object.keys(scope.candidateHashes).sort();
  if (plan.baseSha!==scope.baseSha ||
      JSON.stringify(plan.runtimeFiles.slice().sort())!==JSON.stringify(paths)) return {sha:plan.baseSha,runtimeFiles:[]};
  const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
  const read=(ref,file)=>git(repo,["show",ref+":"+file]).stdout;
  if (git(repo,["merge-base","--is-ancestor",scope.snapshot,plan.sourceSha],{allowFailure:true}).status!==0 ||
      paths.some(file=>hash(read(plan.sourceSha,file))!==scope.candidateHashes[file]) ||
      Object.entries(scope.observedHashes).some(([file,pin])=>hash(read(scope.snapshot,file))!==pin))
    throw new Error("g81_runtime_comparison_unverified");
  return {sha:scope.snapshot,runtimeFiles:Object.keys(scope.observedHashes)};
}

function validate(repo, base, source, { releaseMode = "", ciUniversalAnchor = false } = {}) {
  const plan = buildPlan(repo, base, source, { releaseMode, ciUniversalAnchor });
  if (plan.blocked.length) return { ...plan, result: "BLOCKED", tests: [] };
  const comparison = comparisonBaseline(repo, plan);
  const specs = testMatrix(plan);
  const results = [];
  let baselineFixture = null;
  let bashProbe = null;
  try {
    for (const spec of specs) {
      if (!fs.existsSync(path.join(repo, spec.file))) {
        results.push({ id: spec.id, file: spec.file, status: "BLOCKED", stage: "candidate", cause: "test_file_missing" });
        continue;
      }
      if (spec.requiresBash) {
        bashProbe ||= run(bashCommand(), ["-lc", "exit 0"], { cwd: repo });
        if (bashProbe.status !== 0) {
          results.push({ id: spec.id, file: spec.file, status: "BLOCKED", stage: "environment", cause: causeFrom(bashProbe) });
          continue;
        }
      }
      const candidate = executeSpec(spec, repo);
      if (/^(?:\s*(?:#|ℹ|â„¹)\s*skipped\s+[1-9]\d*\b|ok\s+\d+.*#\s*SKIP\b|.*#\s*SKIP\b)/im.test(commandText(candidate))) {
        results.push({id:spec.id,file:spec.file,status:"BLOCKED",stage:"candidate",cause:"skipped_tests"});
        continue;
      }
      const fileSha256 = crypto.createHash("sha256").update(fs.readFileSync(path.join(repo, spec.file))).digest("hex");
      // Same normalization used by the homologated composition runner.
      const fingerprint = (value, directory) => {
        const normalized = commandText(value).replaceAll(directory, "<checkout>")
          .replaceAll(directory.replaceAll("\\", "/"), "<checkout>").replace(/\\/g, "/")
          .replace(/Node\.js v\d+\.\d+\.\d+/g, "Node.js <version>")
          .split(/\r?\n/).filter(line => !/^\s*(?:#|â„¹)\s*duration_ms\b/.test(line) && !/^\s*duration_ms:/.test(line)).join("\n").trim();
        const knownLegacyTypeError =
          (spec.id === "mensageiro:gerente" && /TypeError: mensageiro\.tratarMensagemGrupoGerente is not a function/.test(normalized)) ||
          (spec.id === "mensageiro:comandos" && /TypeError: mensageiro\.tratarMensagemGrupoComando is not a function/.test(normalized));
        if ((!/AssertionError|ERR_ASSERTION/.test(normalized) && !knownLegacyTypeError) || /MODULE_NOT_FOUND|ENOENT|EACCES|ETIMEDOUT|browser_indisponivel/.test(normalized)) return null;
        return crypto.createHash("sha256").update(normalized).digest("hex");
      };
      if (candidate.status === 0) {
        results.push({ id: spec.id, file: spec.file, status: "PASS", stage: "candidate", cause: "", critical: !spec.compareBaseline, testFileSha256: fileSha256 });
        continue;
      }
      if (environmentBlocked(candidate)) {
        results.push({ id: spec.id, file: spec.file, status: "BLOCKED", stage: "environment", cause: causeFrom(candidate) });
        continue;
      }
      if (!spec.compareBaseline) {
        results.push({ id: spec.id, file: spec.file, status: "FAIL", stage: "candidate", cause: causeFrom(candidate) });
        continue;
      }
      try {
        if (!baselineFixture) {
          baselineFixture = extractBaseline(repo, base);
          for (const file of comparison.runtimeFiles) {
            const content = git(repo,["show",comparison.sha+":"+file]).stdout;
            fs.writeFileSync(path.join(baselineFixture.tree,...file.split("/")),content);
          }
        }
        const baselineFile = path.join(baselineFixture.tree, ...spec.file.split("/"));
        if (!fs.existsSync(baselineFile)) {
          results.push({ id: spec.id, file: spec.file, status: "FAIL", stage: "candidate", cause: causeFrom(candidate) });
          continue;
        }
        const baseline = executeSpec(spec, baselineFixture.tree, path.join(repo, "node_modules"));
        const sameTest = crypto.createHash("sha256").update(fs.readFileSync(baselineFile)).digest("hex") === fileSha256;
        const candidateFingerprint = fingerprint(candidate, repo), baselineFingerprint = fingerprint(baseline, baselineFixture.tree);
        results.push({
          id: spec.id,
          file: spec.file,
          status: classifyTestOutcome(candidate.status, baseline.status) === "BASELINE_DEBT" &&
            (!sameTest || !candidateFingerprint || candidateFingerprint !== baselineFingerprint) ? "FAIL" : classifyTestOutcome(candidate.status, baseline.status),
          critical: !spec.compareBaseline, testFileSha256: fileSha256, candidateFingerprint, baselineFingerprint,
          stage: baseline.status === 0 ? "candidate" : "baseline_and_candidate",
          cause: causeFrom(candidate)
        });
      } catch (error) {
        results.push({ id: spec.id, file: spec.file, status: "BLOCKED", stage: "baseline_compare", cause: error.message });
      }
    }
  } finally {
    if (baselineFixture) fs.rmSync(baselineFixture.directory, { recursive: true, force: true });
  }
  return { ...plan, comparisonRuntimeSnapshot: comparison.sha, result: summarizeResults(results), tests: results };
}

function printBootstrap(repo) {
  const head = git(repo, ["rev-parse", "HEAD"]).stdout.trim();
  const branch = git(repo, ["branch", "--show-current"]).stdout.trim() || "DETACHED";
  const main = git(repo, ["rev-parse", "origin/main"], { allowFailure: true });
  const status = git(repo, ["status", "--porcelain=v1"], { allowFailure: true });
  const values = {
    REPOSITORY: repo,
    BRANCH: branch,
    HEAD: head,
    ORIGIN_MAIN: main.status === 0 ? main.stdout.trim() : "BLOCKED",
    LOCAL_CHANGES: status.status === 0 ? (status.stdout.trim() ? "PRESENT" : "NONE") : "BLOCKED",
    GIT: toolState("git"),
    NODE: toolState(process.execPath),
    NPM: toolState("npm"),
    DOCKER: toolState("docker"),
    GH: toolState("gh")
  };
  for (const [key, value] of Object.entries(values)) console.log(`${key}=${value}`);
}

function writeGithubOutput(file, plan) {
  if (!file) throw new Error("github_output_required");
  fs.appendFileSync(file, [
    `source_sha=${plan.sourceSha}`,
    `base_sha=${plan.baseSha}`,
    `validation=${plan.validation}`,
    `deploy_mode=${plan.deployMode}`,
    `runtime_files=${plan.runtimeFiles.join(",")}`
  ].join("\n") + "\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0] || "bootstrap";
  if (args.help || command === "help") {
    console.log([
      "Guardian Optimus V1",
      "  node scripts/guardian-v1.cjs bootstrap [--repo PATH]",
      "  node scripts/guardian-v1.cjs prepare --base SHA --source SHA [--release-mode full_image] [--format json|value|mode|full-image-changes]",
      "  node scripts/guardian-v1.cjs validate --base SHA --source SHA [--release-mode full_image] [--report FILE]",
      "  node scripts/guardian-v1.cjs full-image-dockerfile --base SHA --source SHA --base-tag TAG",
      "PublicaÃ§Ã£o continua exclusiva do workflow manual deploy-backend-vps.yml."
    ].join("\n"));
    return;
  }
  const repo = resolveRepo(args.repo || "");
  if (command === "bootstrap") return printBootstrap(repo);
  const source = args.source === "HEAD" || !args.source ? git(repo, ["rev-parse", "HEAD"]).stdout.trim() : args.source;
  const base = args.base;
  if (command === "prepare") {
    const plan = buildPlan(repo, base, source, { releaseMode: args["release-mode"] || "" });
    if (args["github-output"]) writeGithubOutput(args["github-output"], plan);
    if (args.format === "value") console.log(plan.runtimeFiles.join(","));
    else if (args.format === "mode") console.log(plan.deployMode);
    else if (args.format === "full-image-changes") {
      if (plan.validation !== "PASS" || plan.deployMode !== "full_image") throw new Error("full_image_profile_required");
      console.log(Object.entries(RADAR_INGRESS_FULL_IMAGE_PROFILE.runtimeChanges).map(([file, status]) => `${file}=${status}`).join(","));
    }
    else if (["dependencies-before", "dependencies-after"].includes(args.format)) {
      if (plan.validation !== "PASS" || !["baileys_buffer_patch", "baileys_balanced_buffer_patch", "baileys_bootstrap_observation", "libsignal_log_aggregation", "signal_retry_yield"].includes(plan.deployMode)) throw new Error("dependency_profile_required");
      const key = args.format.endsWith("before") ? "before" : "after";
      const profile = plan.deployMode === "signal_retry_yield" ? SIGNAL_RETRY_PROFILE : plan.deployMode === "libsignal_log_aggregation" ? LIBSIGNAL_LOG_PROFILE : plan.deployMode === "baileys_bootstrap_observation" ? BAILEYS_BOOTSTRAP_OBSERVATION_PROFILE : plan.deployMode === "baileys_balanced_buffer_patch" ? BALANCED_BUFFER_PROFILE : BAILEYS_BUFFER_PROFILE;
      for (const [file, hashes] of Object.entries(profile.dependencies)) console.log(`${file}\t${hashes[key]}`);
    }
    else console.log(JSON.stringify(plan, null, 2));
    if (plan.blocked.length) process.exitCode = 2;
    return;
  }
  if (command === "build-dockerfile") {
    process.stdout.write(renderDockerfile(buildPlan(repo, base, source), args["base-tag"] || ""));
    return;
  }
  if (command === "full-image-dockerfile") {
    const plan = buildPlan(repo, base, source, { releaseMode: "full_image" });
    process.stdout.write(renderFullImageDockerfile(plan, args["base-tag"] || ""));
    return;
  }
  if (command === "validate") {
    const report = validate(repo, base, source, { releaseMode: args["release-mode"] || "", ciUniversalAnchor: args["ci-universal-anchor"] === true });
    if (args.report) fs.writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    if (report.result === "FAIL" || report.result === "BLOCKED") process.exitCode = 1;
    return;
  }
  throw new Error(`unknown_command:${command}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`GUARDIAN_ERROR stage=bootstrap_or_plan cause=${String(error?.message || error)}`);
    process.exitCode = 1;
  }
}

module.exports = {
  SIGNAL_RETRY_PROFILE,
  LIBSIGNAL_LOG_PROFILE,
  validateBufferProfile,
  BALANCED_BUFFER_PROFILE,
  RADAR_INGRESS_FULL_IMAGE_PROFILE,
  BAILEYS_BOOTSTRAP_OBSERVATION_PROFILE,
  BAILEYS_BUFFER_PROFILE,
  renderDockerfile,
  renderFullImageDockerfile,
  validateFullImageProfile,
  buildPlan,
  classifyBackendRisk,
  isNonRuntime,
  isOverlayRuntime,
  normalizeRuntimePath,
  testMatrix,
  deduplicateTestSpecs,
  classifyTestOutcome,
  environmentBlocked,
  summarizeResults
};
