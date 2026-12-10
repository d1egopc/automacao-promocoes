const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { assertAbsolute, assertDurableStorage } = require("../../durable-path");

const SCHEMA_VERSION = 3;
const TERMINAL_EXECUTION_STATUSES = new Set(["confirmed", "ambiguous", "failed", "blocked"]);

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function id(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

const INSTANCE_TOKEN = crypto.randomUUID();
const PROCESS_STARTED_AT = Date.now() - process.uptime() * 1000;

function processIdentity(pid) {
  if (process.platform !== "linux") return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return {
      boot: fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(),
      namespace: fs.readlinkSync("/proc/self/ns/pid"),
      start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]
    };
  } catch { return null; }
}

function lockFailure(reason) {
  const error = new Error(`mensageiro_v3_lock_timeout:${reason}`);
  error.code = "MENSAGEIRO_V3_LOCK_BUSY";
  error.reason = reason;
  return error;
}

function ownerTerminated(lock) {
  if (!Number.isInteger(lock?.pid) || lock.pid < 1) return false;
  if (!lock.identity) {
    // Legacy timestamps + PID cannot prove death across container namespaces:
    // another live container may also have PID 1 and share this directory.
    // Such locks require a separately authorized, quiesced recovery.
    return false;
  }
  const self = processIdentity(process.pid);
  if (!self || lock.version !== 2 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(lock.identity.boot || "") ||
      !/^pid:\[\d+\]$/.test(lock.identity.namespace || "") || !/^\d+$/.test(lock.identity.start || "") ||
      typeof lock.token !== "string" || typeof lock.instance !== "string") return false;
  if (self.boot !== lock.identity.boot) return true;
  if (self.namespace !== lock.identity.namespace) return false;
  const current = processIdentity(lock.pid);
  if (current) return current.start !== lock.identity.start;
  try { process.kill(lock.pid, 0); } catch (error) { return error.code === "ESRCH"; }
  return false;
}

function nowIso(clock) {
  return new Date(typeof clock === "function" ? clock() : Date.now()).toISOString();
}

function emptyState() {
  return { schemaVersion: SCHEMA_VERSION, revision: 0, workspaces: {}, deletedIds: { profiles: {}, schedules: {} }, workspaceFences: {} };
}

function occurrenceTimestamp(value) {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) throw new Error("ocorrencia_invalida");
  return new Date(timestamp).toISOString();
}

function buildOccurrenceBaseKey(workspaceId, scheduleId, revision, occurrenceAt) {
  return JSON.stringify([String(workspaceId), String(scheduleId), Number(revision), occurrenceTimestamp(occurrenceAt)]);
}

function buildOccurrenceKey(workspaceId, scheduleId, revision, occurrenceAt, destination) {
  return JSON.stringify([String(workspaceId), String(scheduleId), Number(revision), occurrenceTimestamp(occurrenceAt), String(destination)]);
}

function zonedParts(timestamp, timezone) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

function zonedToTimestamp(parts, timezone) {
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const represented = zonedParts(guess, timezone);
  const representedAsUtc = Date.UTC(represented.year, represented.month - 1, represented.day, represented.hour, represented.minute, represented.second);
  return guess - (representedAsUtc - guess);
}

function nextOccurrenceAt(occurrenceAt, intervalMs, now, timezone) {
  const origin = Date.parse(occurrenceAt);
  const interval = Number(intervalMs);
  const current = Number(now);
  if (!Number.isFinite(origin) || !Number.isFinite(interval) || interval <= 0) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  if (timezone && interval % dayMs === 0) {
    try {
      const days = interval / dayMs;
      let local = zonedParts(origin, timezone);
      let candidate;
      do {
        const localUtc = Date.UTC(local.year, local.month - 1, local.day) + days * dayMs;
        const date = new Date(localUtc);
        local = { ...local, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
        candidate = zonedToTimestamp(local, timezone);
      } while (candidate <= current);
      return new Date(candidate).toISOString();
    } catch {
      // Invalid timezone data fails back to the explicit instant interval.
    }
  }
  const missed = current > origin ? Math.floor((current - origin) / interval) + 1 : 1;
  return new Date(origin + missed * interval).toISOString();
}

function ensureState(state) {
  const base = state && typeof state === "object" ? state : emptyState();
  if (base.schemaVersion !== SCHEMA_VERSION) throw new Error("mensageiro_v3_schema_incompativel");
  base.revision = Number.isInteger(base.revision) ? base.revision : 0;
  base.workspaces = base.workspaces && typeof base.workspaces === "object" ? base.workspaces : {};
  base.deletedIds = base.deletedIds && typeof base.deletedIds === "object" ? base.deletedIds : { profiles: {}, schedules: {} };
  base.deletedIds.profiles ||= {};
  base.deletedIds.schedules ||= {};
  base.workspaceFences = base.workspaceFences && typeof base.workspaceFences === "object" ? base.workspaceFences : {};
  for (const workspace of Object.values(base.workspaces)) {
    if (!workspace || typeof workspace !== "object") continue;
    workspace.claims = workspace.claims && typeof workspace.claims === "object" ? workspace.claims : {};
    workspace.occurrences = workspace.occurrences && typeof workspace.occurrences === "object" ? workspace.occurrences : {};
  }
  return base;
}

function freshWorkspace(workspaceId) {
  return {
    id: workspaceId,
    revision: 0,
    profiles: {},
    schedules: {},
    claims: {},
    occurrences: {},
    audit: []
  };
}

class V3Store {
  constructor({ filePath, clock = Date.now, requireExisting = false } = {}) {
    if (!filePath) throw new Error("filePath_obrigatorio");
    this.filePath = assertAbsolute(filePath, "filePath_invalido");
    if (requireExisting) assertDurableStorage(this.filePath);
    this.clock = clock;
    this.lockPath = `${this.filePath}.lock`;
    this.migrationMarkerPath = `${this.filePath}.migration-authority`;
    this.transactionDepth = 0;
    this.state = ensureState(this.read());
  }

  read() {
    try { return JSON.parse(fs.readFileSync(this.filePath, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") {
        if (fs.existsSync(this.migrationMarkerPath)) throw new Error("mensageiro_v3_authority_missing");
        return emptyState();
      }
      throw error;
    }
  }

  reload() { this.state = ensureState(this.read()); return clone(this.state); }

  _withFileLock(fn) {
    // Serialize lock metadata transitions too: stat/unlink alone is a TOCTOU
    // race between reclaimers. A crashed transition guard remains fail-closed.
    const guard = `${this.lockPath}.guard`;
    const transition = action => {
      try { fs.mkdirSync(guard, { mode: 0o700 }); }
      catch (error) { if (error.code === "EEXIST") throw lockFailure("transition_busy_or_interrupted"); throw error; }
      try { return action(); } finally { fs.rmdirSync(guard); }
    };
    const token = crypto.randomUUID();
    let fd;
    transition(() => {
      try {
        const stat = fs.lstatSync(this.lockPath);
        if (!stat.isFile() || stat.size > 4096) throw lockFailure("owner_ambiguous");
        let previous;
        try { previous = JSON.parse(fs.readFileSync(this.lockPath, "utf8")); }
        catch { throw lockFailure("owner_partial_or_invalid"); }
        if (!ownerTerminated(previous)) throw lockFailure(previous?.identity ? "owner_alive_or_unproven" : "legacy_or_unidentified_owner");
        fs.unlinkSync(this.lockPath);
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      const owner = { version: 2, token, instance: INSTANCE_TOKEN, pid: process.pid,
        processStartedAt: PROCESS_STARTED_AT, identity: processIdentity(process.pid), at: new Date().toISOString() };
      fd = fs.openSync(this.lockPath, "wx", 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(owner)); fs.fsyncSync(fd); }
      catch (error) { fs.closeSync(fd); fd = undefined; throw error; }
    });
    try { return fn(); }
    finally {
      try {
        // An alive owner cannot be reclaimed by any compliant contender. Release
        // must not compete for the transition guard (which a contender may hold).
        const actual = fs.lstatSync(this.lockPath);
        const held = fs.fstatSync(fd);
        const record = JSON.parse(fs.readFileSync(this.lockPath, "utf8"));
        if (!actual.isFile() || actual.dev !== held.dev || actual.ino !== held.ino || record.token !== token) throw lockFailure("ownership_changed");
        fs.unlinkSync(this.lockPath);
      } finally { fs.closeSync(fd); }
    }
  }

  _workspace(workspaceId, create = false) {
    const key = String(workspaceId || "").trim();
    if (!key) throw new Error("workspace_obrigatoria");
    let workspace = this.state.workspaces[key];
    if (!workspace && create) workspace = this.state.workspaces[key] = freshWorkspace(key);
    if (!workspace) throw new Error("workspace_nao_encontrada");
    return workspace;
  }

  _fenceEntry(workspaceId) {
    const idValue = String(workspaceId || "").trim();
    if (!idValue) throw new Error("workspace_obrigatoria");
    return this.state.workspaceFences[idValue] || { status: "LEGACY", revision: 0 };
  }

  getWorkspaceFence(workspaceId) { return clone(this._fenceEntry(workspaceId)); }

  transitionWorkspaceFence(workspaceId, nextStatus, details = {}) {
    const allowed = { LEGACY: ["PREPARING"], PREPARING: ["QUIESCED"], QUIESCED: ["V3_MIGRATED"], V3_MIGRATED: [] };
    return this._mutate(() => {
      const idValue = String(workspaceId || "").trim();
      if (!idValue || !Object.prototype.hasOwnProperty.call(allowed, nextStatus)) throw new Error("fence_estado_invalido");
      const current = this._fenceEntry(idValue);
      if (current.status === nextStatus) return clone(current);
      if (!allowed[current.status]?.includes(nextStatus)) throw new Error("fence_transicao_invalida");
      const next = { ...current, ...clone(details), status: nextStatus, revision: Number(current.revision || 0) + 1, updatedAt: nowIso(this.clock) };
      if (nextStatus === "V3_MIGRATED") {
        fs.mkdirSync(path.dirname(this.migrationMarkerPath), { recursive: true });
        fs.writeFileSync(this.migrationMarkerPath, JSON.stringify({ workspaceId: idValue, revision: next.revision, at: next.updatedAt }), { mode: 0o600 });
      }
      this.state.workspaceFences[idValue] = next;
      this._touch(this._workspace(idValue, true), "workspace_fence_transition", { status: nextStatus, fenceRevision: next.revision });
      return next;
    });
  }

  _persist() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.state, null, 2), "utf8");
      // Windows disposable fixtures may reject fsync on this handle. Linux
      // CI/production keeps the durability barrier required by the contract.
      if (process.platform !== "win32") fs.fsyncSync(fd);
    } catch (error) {
      try { fs.closeSync(fd); } catch {}
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw error;
    }
    fs.closeSync(fd);
    try {
      if (process.platform === "win32" && fs.existsSync(this.filePath)) {
        // Windows disposable fixtures may reject rename-over-open-file. The
        // production/CI path is Linux and remains same-filesystem rename.
        fs.copyFileSync(tmp, this.filePath);
        fs.rmSync(tmp, { force: true });
      } else {
        fs.renameSync(tmp, this.filePath);
        if (process.platform !== "win32") {
          try {
            const dirFd = fs.openSync(dir, "r");
            try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
          } catch (error) {
            if (error.code !== "EINVAL" && error.code !== "EISDIR") throw error;
          }
        }
      }
    } catch (error) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw error;
    }
  }

  _touch(workspace, event, details = {}) {
    const at = nowIso(this.clock);
    workspace.revision += 1;
    this.state.revision += 1;
    workspace.audit.push({ at, event, ...details });
    workspace.audit = workspace.audit.slice(-500);
    if (this.transactionDepth === 0) this._persist();
    return at;
  }

  transaction(fn) {
    if (typeof fn !== "function") throw new Error("transacao_funcao_obrigatoria");
    if (this.transactionDepth > 0) return clone(fn());
    return this._withFileLock(() => {
      this.state = ensureState(this.read());
      const before = clone(this.state);
      this.transactionDepth = 1;
      try {
        const result = fn();
        this._persist();
        return clone(result);
      } catch (error) {
        this.state = before;
        throw error;
      } finally {
        this.transactionDepth = 0;
      }
    });
  }

  _mutate(fn) {
    if (this.transactionDepth > 0) return clone(fn());
    return this._withFileLock(() => {
      // Always load the last committed revision while holding the lock. This
      // makes two independent scheduler/store instances serialize safely.
      this.state = ensureState(this.read());
      const before = clone(this.state);
      try {
        const result = fn();
        return clone(result);
      } catch (error) {
        this.state = before;
        throw error;
      }
    });
  }

  _newEntityId(prefix, collection, deletedCollection) {
    let value;
    do { value = id(prefix); } while (collection[value] || this.state.deletedIds[deletedCollection]?.[value]);
    return value;
  }

  createProfile({ workspaceId, sessionId, name }) {
    return this._mutate(() => {
      const workspace = this._workspace(workspaceId, true);
      const profileId = this._newEntityId("profile", workspace.profiles, "profiles");
      const profile = {
        id: profileId,
        workspaceId: String(workspaceId),
        sessionId: String(sessionId || ""),
        name: String(name || "").trim(),
        active: false,
        revision: 1,
        cards: {
          scheduled: { active: false, revision: 1 },
          commands: { active: false, revision: 1 },
          attendance: { active: false, revision: 1 },
          groupManager: { active: false, revision: 1 },
          welcome: { active: false, revision: 1 },
          farewell: { active: false, revision: 1 },
          faq: { active: false, revision: 1 },
          flows: { active: false, revision: 1 },
          quickReplies: { active: false, revision: 1 }
        },
        destinations: [],
        createdAt: nowIso(this.clock),
        updatedAt: nowIso(this.clock)
      };
      workspace.profiles[profileId] = profile;
      this._touch(workspace, "profile_created", { profileId });
      return profile;
    });
  }

  getProfile(workspaceId, profileId) {
    const p = this._workspace(workspaceId).profiles[String(profileId || "")];
    return p ? clone(p) : null;
  }

  listProfiles(workspaceId) {
    return Object.values(this._workspace(workspaceId).profiles).map(clone);
  }

  updateProfile(workspaceId, profileId, patch, { expectedRevision } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const p = w.profiles[String(profileId || "")];
      if (!p) throw new Error("perfil_nao_encontrado");
      if (expectedRevision !== undefined && Number(expectedRevision) !== p.revision) throw new Error("conflito_revisao");
      const allowed = ["name", "sessionId", "attendanceSessionId", "active", "destinations"];
      for (const key of allowed) if (patch && patch[key] !== undefined) p[key] = clone(patch[key]);
      p.revision += 1; p.updatedAt = nowIso(this.clock);
      this._touch(w, "profile_updated", { profileId, profileRevision: p.revision });
      return p;
    });
  }

  saveCard(workspaceId, profileId, card, patch, { expectedRevision } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const p = w.profiles[String(profileId || "")];
      if (!p) throw new Error("perfil_nao_encontrado");
      if (!Object.prototype.hasOwnProperty.call(p.cards, card)) throw new Error("card_invalido");
      const current = p.cards[card];
      if (expectedRevision !== undefined && Number(expectedRevision) !== current.revision) throw new Error("conflito_revisao");
      if(patch?.configuration?.universal) {
        patch=clone(patch);
        patch.configuration.universal=require("../../../mensageiro-v4/module-contract").normalizeModule(card,patch.configuration.universal,p.destinations||[]);
        if(card!=="attendance") {
          patch.configuration.grupos=patch.configuration.universal.groups||[];
          patch.configuration.gruposConfigurados=patch.configuration.universal.groups!==undefined;
        }
        if(Buffer.byteLength(JSON.stringify(patch.configuration))>9*1024*1024) throw new Error("configuracao_grande");
      }
      p.cards[card] = { ...current, ...clone(patch), revision: current.revision + 1, updatedAt: nowIso(this.clock) };
      p.revision += 1; p.updatedAt = nowIso(this.clock);
      this._touch(w, "card_saved", { profileId, card, cardRevision: p.cards[card].revision });
      return p.cards[card];
    });
  }

  canExecuteCard(workspaceId, profileId, card) {
    const profile = this.getProfile(workspaceId, profileId);
    return Boolean(profile && profile.active === true && profile.cards?.[card]?.active === true);
  }

  createSchedule(workspaceId, profileId, input) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const p = w.profiles[String(profileId || "")];
      if (!p) throw new Error("perfil_nao_encontrado");
      // A configuration may be saved before its card is activated. Execution
      // remains fail-closed in effectiveSchedules/scheduler; the compat layer
      // opts into this persistence-only path for the original UI.
      if (!p.cards.scheduled || (p.cards.scheduled.active !== true && input?.allowInactive !== true)) throw new Error("card_programacoes_inativo");
      const destinations = [...new Set((input?.destinations || []).map(String).map(x => x.trim()).filter(Boolean))];
      if (!destinations.length) throw new Error("destinos_obrigatorios");
      if (input?.content === null || input?.content === undefined) throw new Error("conteudo_obrigatorio");
      const scheduleId = this._newEntityId("schedule", w.schedules, "schedules");
      require("../../../mensageiro-v4/schedule-options").assertSchedule(p,{...input,destinations});
      const schedule = {
        id: scheduleId, workspaceId: String(workspaceId), profileId: String(profileId),
        active: false, revision: 1, name: String(input?.name || "").trim(),
        timezone: String(input?.timezone || "America/Sao_Paulo"),
        nextRunAt: input?.nextRunAt || null, intervalMs: Number(input?.intervalMs || 0) || 0,
        destinations, content: clone(input?.content || null), artifactId: input?.artifactId ? String(input.artifactId) : null,
        createdAt: nowIso(this.clock), updatedAt: nowIso(this.clock)
      };
      w.schedules[scheduleId] = schedule;
      this._touch(w, "schedule_created", { profileId, scheduleId });
      return schedule;
    });
  }

  getSchedule(workspaceId, scheduleId) {
    const s = this._workspace(workspaceId).schedules[String(scheduleId || "")];
    return s ? clone(s) : null;
  }

  listSchedules(workspaceId, { includeInactive = false } = {}) {
    return Object.values(this._workspace(workspaceId).schedules)
      .filter(s => includeInactive || s.active === true).map(clone);
  }

  updateSchedule(workspaceId, scheduleId, patch, { expectedRevision } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const s = w.schedules[String(scheduleId || "")];
      if (!s) throw new Error("programacao_nao_encontrada");
      if (expectedRevision !== undefined && Number(expectedRevision) !== s.revision) throw new Error("conflito_revisao");
      if (patch?.profileId && patch.profileId !== s.profileId) throw new Error("proprietario_imutavel");
      if (patch?.workspaceId && patch.workspaceId !== s.workspaceId) throw new Error("workspace_imutavel");
      const allowed = ["name", "active", "timezone", "nextRunAt", "intervalMs", "destinations", "content", "artifactId"];
      for (const key of allowed) if (patch[key] !== undefined) s[key] = clone(patch[key]);
      if (Array.isArray(s.destinations)) s.destinations = [...new Set(s.destinations.map(String).map(x => x.trim()).filter(Boolean))];
      require("../../../mensageiro-v4/schedule-options").assertSchedule(w.profiles[s.profileId],s);
      if (patch?.active === false) s.deactivatedAt = nowIso(this.clock);
      if (patch?.active === true) delete s.deactivatedAt;
      s.revision += 1; s.updatedAt = nowIso(this.clock);
      this._touch(w, "schedule_updated", { profileId: s.profileId, scheduleId, scheduleRevision: s.revision });
      return s;
    });
  }

  activateSchedule(workspaceId, scheduleId, expectedRevision) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const s = w.schedules[String(scheduleId || "")];
      if (!s) throw new Error("programacao_nao_encontrada");
      if (expectedRevision !== undefined && Number(expectedRevision) !== s.revision) throw new Error("conflito_revisao");
      const currentNow = Number(this.clock());
      if (s.active !== true && s.deactivatedAt && Number(s.intervalMs) > 0 && s.nextRunAt && Date.parse(s.nextRunAt) <= currentNow) {
        const next = s.content?.recurrenceV4 ? require("../../../mensageiro-v4/schedule-options").next(s.content.recurrenceV4,currentNow,s.id) : nextOccurrenceAt(s.nextRunAt, s.intervalMs, currentNow, s.timezone);
        if (next) s.nextRunAt = next;
      }
      s.active = true;
      delete s.deactivatedAt;
      s.revision += 1; s.updatedAt = nowIso(this.clock);
      this._touch(w, "schedule_updated", { profileId: s.profileId, scheduleId, scheduleRevision: s.revision });
      return s;
    });
  }
  deactivateSchedule(workspaceId, scheduleId, expectedRevision) { return this.updateSchedule(workspaceId, scheduleId, { active: false }, { expectedRevision }); }

  deleteSchedule(workspaceId, scheduleId, { expectedRevision } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const idValue = String(scheduleId || ""); const s = w.schedules[idValue];
      if (!s) return { deleted: false, alreadyDeleted: Boolean(this.state.deletedIds.schedules[idValue]) };
      if (expectedRevision !== undefined && Number(expectedRevision) !== s.revision) throw new Error("conflito_revisao");
      delete w.schedules[idValue];
      this.state.deletedIds.schedules[idValue] = { workspaceId: String(workspaceId), profileId: s.profileId, deletedAt: nowIso(this.clock) };
      this._touch(w, "schedule_deleted", { profileId: s.profileId, scheduleId: idValue });
      return { deleted: true, scheduleId: idValue };
    });
  }

  deleteProfile(workspaceId, profileId, { expectedRevision } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const idValue = String(profileId || ""); const p = w.profiles[idValue];
      if (!p) return { deleted: false, alreadyDeleted: Boolean(this.state.deletedIds.profiles[idValue]) };
      if (expectedRevision !== undefined && Number(expectedRevision) !== p.revision) throw new Error("conflito_revisao");
      const scheduleIds = Object.values(w.schedules).filter(s => s.profileId === idValue).map(s => s.id);
      for (const sid of scheduleIds) { delete w.schedules[sid]; this.state.deletedIds.schedules[sid] = { workspaceId: String(workspaceId), profileId: idValue, deletedAt: nowIso(this.clock) }; }
      delete w.profiles[idValue];
      this.state.deletedIds.profiles[idValue] = { workspaceId: String(workspaceId), deletedAt: nowIso(this.clock) };
      this._touch(w, "profile_deleted", { profileId: idValue, scheduleIds });
      return { deleted: true, profileId: idValue, scheduleIds };
    });
  }

  effectiveSchedules(workspaceId, now = Date.now()) {
    const w = this._workspace(workspaceId);
    const ownerWorkspaceId = String(workspaceId);
    return Object.values(w.schedules).filter(s => s.workspaceId === ownerWorkspaceId && s.active === true && Array.isArray(s.destinations) && s.destinations.length > 0 && s.nextRunAt && Date.parse(s.nextRunAt) <= now)
      .filter(s => w.profiles[s.profileId]?.workspaceId === ownerWorkspaceId && w.profiles[s.profileId]?.active === true && w.profiles[s.profileId]?.cards?.scheduled?.active === true)
      .map(clone);
  }

  claimExecution(workspaceId, key, details = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const k = String(key);
      if (w.claims[k]) return false;
      const occurrenceKey = details?.occurrenceKey ? String(details.occurrenceKey) : "";
      if (occurrenceKey && w.occurrences[occurrenceKey]) return false;
      const claimedAt = nowIso(this.clock);
      w.claims[k] = { ...clone(details), status: "claimed", claimedAt };
      if (occurrenceKey) w.occurrences[occurrenceKey] = { ...clone(details), claimKey: k, status: "claimed", claimedAt };
      this._touch(w, "execution_claimed", { key: k });
      return true;
    });
  }

  completeExecution(workspaceId, key, { status = "confirmed", occurrenceKey, ...details } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const k = String(key); const claim = w.claims[k];
      if (!claim) return { ok: false, reason: "claim_nao_encontrado" };
      if (!TERMINAL_EXECUTION_STATUSES.has(status)) throw new Error("resultado_execucao_invalido");
      if (TERMINAL_EXECUTION_STATUSES.has(claim.status)) return { ok: true, alreadyCompleted: true, status: claim.status };
      const completedAt = nowIso(this.clock);
      const resolvedOccurrenceKey = String(occurrenceKey || claim.occurrenceKey || "");
      w.claims[k] = { ...claim, ...clone(details), status, completedAt };
      if (resolvedOccurrenceKey) {
        w.occurrences[resolvedOccurrenceKey] = {
          ...(w.occurrences[resolvedOccurrenceKey] || {}),
          ...clone(details), claimKey: k, occurrenceKey: resolvedOccurrenceKey, status, completedAt
        };
      }
      this._touch(w, "execution_completed", { key: k, status, occurrenceKey: resolvedOccurrenceKey || undefined });
      return { ok: true, status, completedAt, occurrenceKey: resolvedOccurrenceKey || undefined };
    });
  }

  recordTransportAck(workspaceId, key, {
    transportMessageId,
    transportAckStatus,
    transportAckObservedAt
  } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId);
      const claimKey = String(key || "");
      const claim = w.claims[claimKey];
      if (!claim) return { ok: false, reason: "claim_nao_encontrado" };
      const status = String(transportAckStatus || "").trim();
      if (!status) throw new Error("ack_status_obrigatorio");
      const messageId = String(transportMessageId || claim.transportMessageId || "").trim();
      if (!messageId) throw new Error("ack_message_id_obrigatorio");
      const observedAt = String(transportAckObservedAt || nowIso(this.clock));
      const patch = {
        transportMessageId: messageId,
        transportAckStatus: status,
        transportAckObservedAt: observedAt
      };
      w.claims[claimKey] = { ...claim, ...patch };
      const occurrenceKey = String(claim.occurrenceKey || "");
      if (occurrenceKey && w.occurrences[occurrenceKey]) w.occurrences[occurrenceKey] = { ...w.occurrences[occurrenceKey], ...patch };
      this._touch(w, "transport_ack_observed", { key: claimKey, status, messageId });
      return { ok: true, status, messageId, observedAt };
    });
  }

  advanceScheduleOccurrence(workspaceId, scheduleId, { occurrenceAt, expectedRevision, now = typeof this.clock === "function" ? this.clock() : Date.now() } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId); const idValue = String(scheduleId || ""); const s = w.schedules[idValue];
      if (!s) return { advanced: false, reason: "schedule_removed" };
      if (expectedRevision !== undefined && Number(expectedRevision) !== s.revision) return { advanced: false, reason: "schedule_revision_changed" };
      const scheduledAt = occurrenceTimestamp(occurrenceAt);
      if (occurrenceTimestamp(s.nextRunAt) !== scheduledAt) return { advanced: false, reason: "occurrence_stale" };
      const baseKey = buildOccurrenceBaseKey(workspaceId, idValue, s.revision, scheduledAt);
      const terminal = TERMINAL_EXECUTION_STATUSES;
      const destinationKeys = (Array.isArray(s.destinations) ? s.destinations : []).map(destination => buildOccurrenceKey(workspaceId, idValue, s.revision, scheduledAt, destination));
      if (!destinationKeys.length || destinationKeys.some(key => !terminal.has(w.occurrences[key]?.status))) {
        return { advanced: false, reason: "ocorrencia_incompleta", occurrenceKey: baseKey };
      }
      const previous = s.nextRunAt;
      const next = s.content?.recurrenceV4 ? require("../../../mensageiro-v4/schedule-options").next(s.content.recurrenceV4,Math.max(Date.parse(scheduledAt),Number(now)),s.id) : Number(s.intervalMs) > 0 ? nextOccurrenceAt(scheduledAt, s.intervalMs, Number(now), s.timezone) : null;
      if (next) {
        if(s.content?.recurrenceV4) s.content.occurrenceIndex=(Number(s.content.occurrenceIndex)||0)+1;
        s.nextRunAt = next;
        s.revision += 1;
        s.updatedAt = nowIso(this.clock);
        this._touch(w, "schedule_occurrence_advanced", { scheduleId: idValue, occurrenceAt: scheduledAt, nextRunAt: next, occurrenceKey: baseKey });
        return { advanced: true, completed: false, occurrenceAt: scheduledAt, previousNextRunAt: previous, nextRunAt: next, occurrenceKey: baseKey };
      }
      s.active = false;
      s.nextRunAt = null;
      s.completedAt = nowIso(this.clock);
      s.revision += 1;
      s.updatedAt = s.completedAt;
      this._touch(w, "schedule_completed", { scheduleId: idValue, occurrenceAt: scheduledAt, occurrenceKey: baseKey });
      return { advanced: true, completed: true, occurrenceAt: scheduledAt, previousNextRunAt: previous, nextRunAt: null, occurrenceKey: baseKey };
    });
  }

  skipOverdueOccurrence(workspaceId, scheduleId, { occurrenceAt, expectedRevision, now, maxLagMs } = {}) {
    return this._mutate(() => {
      const w = this._workspace(workspaceId);
      const s = w.schedules[String(scheduleId || "")];
      if (!s || s.active !== true || Number(s.revision) !== Number(expectedRevision)) return { skipped: false, reason: "configuracao_alterada" };
      const due = occurrenceTimestamp(occurrenceAt);
      const current = Number(now);
      const lag = Number(maxLagMs);
      if (occurrenceTimestamp(s.nextRunAt) !== due || !Number.isFinite(current) || !Number.isFinite(lag) || lag < 0 || current - Date.parse(due) <= lag) {
        return { skipped: false, reason: "ocorrencia_nao_vencida" };
      }
      const next = s.content?.recurrenceV4 ? require("../../../mensageiro-v4/schedule-options").next(s.content.recurrenceV4,current,s.id) : Number(s.intervalMs) > 0 ? nextOccurrenceAt(due, s.intervalMs, current, s.timezone) : null;
      s.nextRunAt = next;
      if (!next) { s.active = false; s.completedAt = nowIso(this.clock); }
      s.revision += 1;
      s.updatedAt = nowIso(this.clock);
      this._touch(w, "schedule_occurrence_skipped", { scheduleId: s.id, occurrenceAt: due, nextRunAt: next, reason: "atraso_sem_replay" });
      return { skipped: true, nextRunAt: next };
    });
  }

  /**
   * Compact only terminal claims that are older than an explicitly supplied
   * replay horizon. Claims are the idempotency fence, so deleting an in-flight
   * claim or its terminal occurrence marker could allow an old event to be
   * sent twice. The method is intentionally opt-in and bounded: callers must
   * provide both the replay horizon and a positive batch limit. Claims with
   * an invalid timestamp or a non-terminal status are retained (fail-closed).
   */
  compactClaims(workspaceId, {
    now = typeof this.clock === "function" ? this.clock() : Date.now(),
    retentionMs,
    replayHorizonMs,
    maxRemovals
  } = {}) {
    return this._mutate(() => {
      const retention = Number(retentionMs);
      const replayHorizon = Number(replayHorizonMs);
      const limit = Number(maxRemovals);
      if (!Number.isFinite(retention) || retention <= 0 ||
        !Number.isFinite(replayHorizon) || replayHorizon <= 0 ||
        retention < replayHorizon) {
        throw new Error("claims_retencao_insegura");
      }
      if (!Number.isInteger(limit) || limit < 1) throw new Error("claims_lote_obrigatorio");

      const workspace = this._workspace(workspaceId);
      const cutoff = Number(now) - retention;
      const eligible = Object.entries(workspace.claims || {})
        .map(([key, claim]) => ({ key, claim, claimedAt: Date.parse(claim?.claimedAt || "") }))
        .filter(entry => Number.isFinite(entry.claimedAt) && entry.claimedAt <= cutoff && TERMINAL_EXECUTION_STATUSES.has(entry.claim?.status))
        .sort((a, b) => a.claimedAt - b.claimedAt)
        .slice(0, limit);

      for (const entry of eligible) delete workspace.claims[entry.key];
      if (eligible.length) {
        this._touch(workspace, "claims_compacted", {
          removed: eligible.length,
          retentionMs: retention,
          replayHorizonMs: replayHorizon,
          cutoff: new Date(cutoff).toISOString()
        });
      }
      return {
        removed: eligible.length,
        remaining: Object.keys(workspace.claims || {}).length,
        cutoff: new Date(cutoff).toISOString(),
        retentionMs: retention,
        replayHorizonMs: replayHorizon
      };
    });
  }

  recordDecision(workspaceId, decision) {
    return this._mutate(() => { const w = this._workspace(workspaceId); this._touch(w, "scheduler_decision", clone(decision)); return true; });
  }

  snapshot() { return clone(this.state); }
}

module.exports = { V3Store, SCHEMA_VERSION, emptyState, buildOccurrenceBaseKey, buildOccurrenceKey, nextOccurrenceAt };
