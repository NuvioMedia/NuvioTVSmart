import { LocalStore } from "../../core/storage/localStore.js";
import {
  DEFAULT_IDB_TIMEOUT_MS,
  canUseIndexedDb,
  createIndexedDbHandle
} from "../../core/storage/indexedDbBackupHelpers.js";
import {
  isPackedProfileEnvelope,
  packProfileEnvelope,
  unpackProfileEnvelope
} from "../../core/storage/profileEnvelopePacking.js";
import { ProfileManager } from "../../core/profile/profileManager.js";
import { getSyncBackoffRemainingMs } from "../../core/sync/syncBackoffPolicy.js";
import { registerSessionTeardownHandler } from "../../core/auth/sessionLifecycle.js";
import { AuthManager } from "../../core/auth/authManager.js";

const PROFILE_SCOPED_VERSION = 1;
const PROFILES_KEY = "profiles";
const SETTINGS_SYNC_DEBOUNCE_MS = 1500;
const SETTINGS_SYNC_PENDING_KEY = "profileSettingsSyncPendingProfiles";

const scheduledSettingsSyncTimers = new Map();
const settingsSyncInFlightByProfile = new Map();
let settingsSyncGeneration = 0;
let loggedSignedOutSettingsEdit = false;
// Normalized envelopes keyed by storage key and memoized on the raw localStorage
// string. Hot-path readers (Home card render, player and ambient ticks) call
// readEnvelope every second on single-core TVs; reparsing, re-normalizing and
// re-serializing an unchanged envelope each time dominated that cost.
const normalizedEnvelopeCache = new Map();

function normalizeProfileId(profileId) {
  const raw = String(profileId ?? ProfileManager.getActiveProfileId() ?? "1").trim();
  return raw || "1";
}

function cloneValue(value) {
  if (value == null) {
    return value;
  }
  return JSON.parse(JSON.stringify(value));
}

function isProfileScopedEnvelope(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    value.__profileScoped === true &&
    Number(value.version || 0) === PROFILE_SCOPED_VERSION &&
    value.profiles &&
    typeof value.profiles === "object"
  );
}

function getKnownProfileIds() {
  const storedProfiles = LocalStore.get(PROFILES_KEY, null);
  const ids = Array.isArray(storedProfiles)
    ? storedProfiles
        .map((profile) => String(profile?.id || profile?.profileIndex || "").trim())
        .filter(Boolean)
    : [];
  if (!ids.includes("1")) {
    ids.unshift("1");
  }
  return Array.from(new Set(ids));
}

function createEmptyEnvelope() {
  return {
    __profileScoped: true,
    version: PROFILE_SCOPED_VERSION,
    profiles: {}
  };
}

function normalizeEnvelopeProfiles(profiles = {}, normalize) {
  const normalized = {};
  Object.entries(profiles || {}).forEach(([profileId, value]) => {
    const normalizedProfileId = normalizeProfileId(profileId);
    normalized[normalizedProfileId] = normalize(cloneValue(value) || {});
  });
  return normalized;
}

function readRawStorageText(key) {
  try {
    const text = localStorage.getItem(key);
    return typeof text === "string" || text === null ? text : undefined;
  } catch (_error) {
    return undefined;
  }
}

function invalidateEnvelopeCache(key) {
  normalizedEnvelopeCache.delete(key);
}

function readEnvelope(
  key,
  normalize,
  legacyProfileIds = null,
  packedStorage = false,
  writeBack = true
) {
  // The memo is keyed on the exact stored string, so any write that bypasses this
  // module (cloud sync, profile cleanup, tests) is picked up on the next read.
  const rawText = readRawStorageText(key);
  const cached = rawText === undefined ? null : normalizedEnvelopeCache.get(key);
  if (cached && cached.rawText === rawText) {
    return cached.envelope;
  }
  invalidateEnvelopeCache(key);

  const stored = LocalStore.get(key, null);
  const storedPacked = packedStorage && isPackedProfileEnvelope(stored);
  let raw = stored;
  if (storedPacked) {
    try {
      raw = unpackProfileEnvelope(stored);
    } catch (error) {
      console.warn("Profile storage could not be unpacked", key, error);
      raw = null;
    }
  }
  if (isProfileScopedEnvelope(raw)) {
    const next = {
      ...raw,
      profiles: normalizeEnvelopeProfiles(raw.profiles, normalize)
    };
    const nextText = JSON.stringify(next);
    const storedEnvelopeText = storedPacked ? JSON.stringify(raw) : rawText;
    let storedTextAfterRead = rawText;
    if (
      writeBack &&
      nextText !==
        (typeof storedEnvelopeText === "string" ? storedEnvelopeText : JSON.stringify(raw))
    ) {
      storedTextAfterRead = persistEnvelope(key, next, packedStorage);
    } else if (writeBack && packedStorage && !storedPacked) {
      // Repack a legacy plain envelope once on read so an already oversized
      // value shrinks even if the next sync write would not fit.
      storedTextAfterRead = persistEnvelope(key, next, packedStorage);
    }
    if (rawText !== undefined && storedTextAfterRead !== null) {
      // storedTextAfterRead is exactly what the write left in storage, so a
      // failed write simply misses the memo on the next read instead of
      // returning stale data.
      normalizedEnvelopeCache.set(key, { rawText: storedTextAfterRead, envelope: next });
    }
    return next;
  }

  if (raw == null) {
    return createEmptyEnvelope();
  }

  const profileIds = Array.isArray(legacyProfileIds)
    ? Array.from(new Set(legacyProfileIds.map((profileId) => normalizeProfileId(profileId))))
    : getKnownProfileIds();
  const normalizedLegacy = normalize(cloneValue(raw) || {});
  const migrated = createEmptyEnvelope();
  profileIds.forEach((profileId) => {
    migrated.profiles[profileId] = cloneValue(normalizedLegacy);
  });
  if (writeBack) {
    persistEnvelope(key, migrated, packedStorage);
  }
  return migrated;
}

function persistEnvelope(key, envelope, packedStorage = false) {
  // The envelope may be the memoized instance; drop it so the next read
  // re-reads whatever the write actually left in storage.
  invalidateEnvelopeCache(key);
  if (packedStorage) {
    let packed = null;
    try {
      packed = packProfileEnvelope(envelope);
    } catch (error) {
      console.warn("Profile storage could not be packed", key, error);
      return null;
    }
    LocalStore.set(key, packed);
    return JSON.stringify(packed);
  }
  LocalStore.set(key, envelope);
  return JSON.stringify(envelope);
}

function readPendingSettingsSyncProfiles() {
  const value = LocalStore.get(SETTINGS_SYNC_PENDING_KEY, {}) || {};
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function markProfileSettingsCloudSyncPending(profileId = null) {
  const normalizedProfileId = normalizeProfileId(profileId);
  const pending = readPendingSettingsSyncProfiles();
  pending[normalizedProfileId] = Math.max(
    Date.now(),
    Number(pending[normalizedProfileId] || 0) + 1
  );
  LocalStore.set(SETTINGS_SYNC_PENDING_KEY, pending);
}

export function getProfileSettingsCloudSyncPendingVersion(profileId = null) {
  const normalizedProfileId = normalizeProfileId(profileId);
  const pending = readPendingSettingsSyncProfiles();
  return pending[normalizedProfileId] == null ? null : pending[normalizedProfileId];
}

export function clearProfileSettingsCloudSyncPending(profileId = null, expectedVersion = null) {
  const normalizedProfileId = normalizeProfileId(profileId);
  const pending = readPendingSettingsSyncProfiles();
  if (!Object.prototype.hasOwnProperty.call(pending, normalizedProfileId)) {
    return;
  }
  if (expectedVersion != null && pending[normalizedProfileId] !== expectedVersion) {
    return;
  }
  delete pending[normalizedProfileId];
  LocalStore.set(SETTINGS_SYNC_PENDING_KEY, pending);
}

export function hasProfileSettingsCloudSyncPending(profileId = null) {
  const normalizedProfileId = normalizeProfileId(profileId);
  const pending = readPendingSettingsSyncProfiles();
  return Object.prototype.hasOwnProperty.call(pending, normalizedProfileId);
}

function ensureProfileValue(
  envelope,
  normalize,
  profileId,
  seedFromPrimary = true,
  persistMissingProfile = true,
  persist = null
) {
  const normalizedProfileId = normalizeProfileId(profileId);
  if (Object.prototype.hasOwnProperty.call(envelope.profiles, normalizedProfileId)) {
    return envelope.profiles[normalizedProfileId];
  }

  const primaryValue = envelope.profiles["1"];
  const seed = seedFromPrimary && primaryValue != null ? cloneValue(primaryValue) : normalize({});
  envelope.profiles[normalizedProfileId] = normalize(seed || {});
  if (persistMissingProfile) {
    persist?.(envelope);
  }
  return envelope.profiles[normalizedProfileId];
}

export function queueProfileSettingsCloudSync(
  profileId = null,
  delayMs = SETTINGS_SYNC_DEBOUNCE_MS
) {
  // Like Android, edits made while signed out stay local: a pending mark would
  // make the first sign-in push them over the account's saved settings. Say so
  // once per session, so a missing setting after a reinstall is explainable.
  if (!AuthManager.isAuthenticated) {
    if (!loggedSignedOutSettingsEdit) {
      loggedSignedOutSettingsEdit = true;
      console.info("[Nuvio] Settings changed while signed out stay on this TV");
    }
    return;
  }
  const normalizedProfileId = normalizeProfileId(profileId);
  const generation = settingsSyncGeneration;
  const profileVersion = ProfileManager.getProfileDataVersion(normalizedProfileId);
  const isCurrent = () =>
    generation === settingsSyncGeneration &&
    profileVersion === ProfileManager.getProfileDataVersion(normalizedProfileId);
  markProfileSettingsCloudSyncPending(normalizedProfileId);
  if (scheduledSettingsSyncTimers.has(normalizedProfileId)) {
    clearTimeout(scheduledSettingsSyncTimers.get(normalizedProfileId));
  }
  const timerId = setTimeout(() => {
    if (!isCurrent()) {
      return;
    }
    scheduledSettingsSyncTimers.delete(normalizedProfileId);
    const runPush = async () => {
      if (!isCurrent()) {
        return;
      }
      const activePush = settingsSyncInFlightByProfile.get(normalizedProfileId);
      if (activePush) {
        await activePush.catch(() => false);
      }
      if (!isCurrent()) {
        return;
      }
      const pushPromise = import("../../core/profile/profileSettingsSyncService.js")
        .then(({ ProfileSettingsSyncService }) =>
          ProfileSettingsSyncService.push(normalizedProfileId)
        )
        .catch((error) => {
          console.warn("Profile settings sync enqueue failed", error);
          return false;
        })
        .finally(() => {
          if (settingsSyncInFlightByProfile.get(normalizedProfileId) === pushPromise) {
            settingsSyncInFlightByProfile.delete(normalizedProfileId);
          }
        });
      settingsSyncInFlightByProfile.set(normalizedProfileId, pushPromise);
      const didPush = await pushPromise;
      if (isCurrent() && !didPush && hasProfileSettingsCloudSyncPending(normalizedProfileId)) {
        const retryDelayMs = getSyncBackoffRemainingMs();
        if (retryDelayMs > 0) {
          queueProfileSettingsCloudSync(normalizedProfileId, Math.max(5000, retryDelayMs));
        }
      }
    };
    void runPush();
  }, delayMs);
  scheduledSettingsSyncTimers.set(normalizedProfileId, timerId);
}

export function cancelProfileSettingsCloudSync(profileId) {
  const id = normalizeProfileId(profileId);
  clearTimeout(scheduledSettingsSyncTimers.get(id));
  scheduledSettingsSyncTimers.delete(id);
  clearProfileSettingsCloudSyncPending(id);
}

export function stopProfileSettingsCloudSync({ waitForInFlight = true } = {}) {
  const pending = waitForInFlight ? [...settingsSyncInFlightByProfile.values()] : [];
  settingsSyncGeneration += 1;
  scheduledSettingsSyncTimers.forEach((timerId) => clearTimeout(timerId));
  scheduledSettingsSyncTimers.clear();
  settingsSyncInFlightByProfile.clear();
  if (!waitForInFlight || pending.length === 0) {
    return Promise.resolve(true);
  }
  return Promise.allSettled(pending).then(() => true);
}

registerSessionTeardownHandler?.(({ waitForInFlight = true } = {}) =>
  stopProfileSettingsCloudSync({ waitForInFlight })
);

export function createProfileScopedStore({
  key,
  normalize,
  merge,
  seedFromPrimary = true,
  persistMissingProfile = true,
  packedStorage = false,
  indexedDbStorage = false,
  legacyProfileIds = null
}) {
  const mergeValues =
    typeof merge === "function"
      ? merge
      : (current, partial) => ({ ...(current || {}), ...(partial || {}) });
  const dbHandle = indexedDbStorage
    ? createIndexedDbHandle({
        databaseName: "nuvio_profile_scoped_store",
        databaseVersion: 1,
        storeName: "envelopes",
        keyPath: "key",
        defaultTimeoutMs: DEFAULT_IDB_TIMEOUT_MS
      })
    : null;
  const recordKey = String(key);
  const storageKey = key;
  let indexedDbMode = false;
  let hydrated = false;
  let memoryEnvelope = null;
  let persistedRawValue = null;
  let persistedVersion = 0;
  let writeVersion = 0;
  let writeChain = Promise.resolve(true);
  let clearGeneration = 0;

  function normalizeEnvelopeText(rawValue) {
    try {
      const parsed = JSON.parse(rawValue);
      if (!isProfileScopedEnvelope(parsed)) {
        return null;
      }
      return {
        ...parsed,
        profiles: normalizeEnvelopeProfiles(parsed.profiles, normalize)
      };
    } catch (_) {
      return null;
    }
  }

  function removeLegacyStorageValue() {
    try {
      if (readRawStorageText(storageKey) !== null && readRawStorageText(storageKey) !== undefined) {
        LocalStore.remove(storageKey);
      }
    } catch (_) {}
    invalidateEnvelopeCache(storageKey);
  }

  function readIndexedDbRecord() {
    if (!dbHandle || !canUseIndexedDb()) {
      return Promise.resolve({ ok: false, rawValue: null });
    }
    return dbHandle
      .open(DEFAULT_IDB_TIMEOUT_MS)
      .then((database) => {
        if (!database) {
          return { ok: false, rawValue: null };
        }
        return dbHandle.withTransaction(database, {
          mode: "readonly",
          timeoutMs: DEFAULT_IDB_TIMEOUT_MS,
          fallbackValue: { ok: false, rawValue: null },
          run: (store, _tx, finish) => {
            const request = store.get(recordKey);
            request.onsuccess = () => {
              const row = request.result;
              finish({
                ok: true,
                rawValue: typeof row?.rawValue === "string" ? row.rawValue : null
              });
            };
            request.onerror = () => finish({ ok: false, rawValue: null });
          }
        });
      })
      .catch(() => ({ ok: false, rawValue: null }));
  }

  async function runIndexedDbTransaction(mode, run) {
    if (!dbHandle || !canUseIndexedDb()) {
      return false;
    }
    const database = await dbHandle.open(DEFAULT_IDB_TIMEOUT_MS).catch(() => null);
    if (!database) {
      return false;
    }
    return Boolean(
      await dbHandle.withTransaction(database, {
        mode,
        timeoutMs: DEFAULT_IDB_TIMEOUT_MS,
        fallbackValue: false,
        run
      })
    );
  }

  function writeIndexedDbRecord(rawValue) {
    return runIndexedDbTransaction("readwrite", (store, tx, finish) => {
      try {
        store.put({ key: recordKey, rawValue, updatedAt: Date.now() });
      } catch (_) {
        finish(false);
        return;
      }
      tx.oncomplete = () => finish(true);
    });
  }

  function deleteIndexedDbRecord() {
    return runIndexedDbTransaction("readwrite", (store, tx, finish) => {
      try {
        store.delete(recordKey);
      } catch (_) {
        finish(false);
        return;
      }
      tx.oncomplete = () => finish(true);
    });
  }

  async function runVersionedWrite(rawValue, version, generation) {
    if (generation !== clearGeneration) {
      return true;
    }
    const ok = await writeIndexedDbRecord(rawValue);
    if (ok) {
      if (version >= persistedVersion) {
        persistedVersion = version;
        persistedRawValue = rawValue;
      }
      return true;
    }
    console.warn("Profile storage write failed", storageKey);
    if (generation === clearGeneration && version === writeVersion) {
      memoryEnvelope =
        (persistedRawValue != null && normalizeEnvelopeText(persistedRawValue)) ||
        createEmptyEnvelope();
    }
    return false;
  }

  function scheduleIndexedDbWrite(rawValue, version) {
    const generation = clearGeneration;
    const operation = writeChain.then(() => runVersionedWrite(rawValue, version, generation));
    writeChain = operation.catch(() => false);
    return writeChain;
  }

  function currentEnvelope() {
    if (indexedDbMode) {
      if (!memoryEnvelope) {
        memoryEnvelope = createEmptyEnvelope();
      }
      return memoryEnvelope;
    }
    return readEnvelope(key, normalize, legacyProfileIds, packedStorage);
  }

  function persistCurrentEnvelope(envelope) {
    if (indexedDbMode) {
      memoryEnvelope = envelope;
      const version = ++writeVersion;
      const rawValue = JSON.stringify(envelope);
      scheduleIndexedDbWrite(rawValue, version);
      return rawValue;
    }
    return persistEnvelope(key, envelope, packedStorage);
  }

  async function hydrateFromIndexedDb() {
    if (!indexedDbStorage) {
      return false;
    }
    if (hydrated) {
      return indexedDbMode;
    }
    hydrated = true;
    if (!canUseIndexedDb() || !dbHandle) {
      indexedDbMode = false;
      return false;
    }
    const record = await readIndexedDbRecord();
    if (record.ok && typeof record.rawValue === "string") {
      const parsed = normalizeEnvelopeText(record.rawValue);
      if (parsed) {
        memoryEnvelope = parsed;
        persistedRawValue = record.rawValue;
        indexedDbMode = true;
        const normalizedText = JSON.stringify(parsed);
        if (normalizedText !== record.rawValue) {
          const version = ++writeVersion;
          scheduleIndexedDbWrite(normalizedText, version);
        }
        removeLegacyStorageValue();
        return true;
      }
      console.warn("Profile storage record is unreadable", storageKey);
    }
    if (!record.ok) {
      indexedDbMode = false;
      return false;
    }
    const legacy = readEnvelope(key, normalize, legacyProfileIds, packedStorage, false);
    const migrated = isProfileScopedEnvelope(legacy) ? legacy : createEmptyEnvelope();
    memoryEnvelope = migrated;
    indexedDbMode = true;
    const rawValue = JSON.stringify(migrated);
    const ok = await writeIndexedDbRecord(rawValue);
    if (!ok) {
      console.warn("Profile storage migration failed", storageKey);
      indexedDbMode = false;
      memoryEnvelope = null;
      return false;
    }
    persistedRawValue = rawValue;
    persistedVersion = writeVersion;
    removeLegacyStorageValue();
    return true;
  }

  async function clearAllStorage() {
    clearGeneration += 1;
    writeVersion += 1;
    persistedVersion = writeVersion;
    memoryEnvelope = createEmptyEnvelope();
    persistedRawValue = JSON.stringify(memoryEnvelope);
    removeLegacyStorageValue();
    if (!indexedDbStorage || !dbHandle || !canUseIndexedDb()) {
      return true;
    }
    const generation = clearGeneration;
    const operation = writeChain.then(async () => {
      if (generation !== clearGeneration) {
        return true;
      }
      const ok = await deleteIndexedDbRecord();
      if (!ok) {
        console.warn("Profile storage clear failed", storageKey);
      }
      return ok;
    });
    writeChain = operation.catch(() => false);
    return writeChain;
  }

  function flushStorage() {
    return writeChain;
  }

  return {
    hydrate() {
      return hydrateFromIndexedDb();
    },

    flush() {
      return flushStorage();
    },

    isIndexedDbActive() {
      return indexedDbMode;
    },

    clearAll() {
      return clearAllStorage();
    },

    getForProfile(profileId) {
      const envelope = currentEnvelope();
      return cloneValue(
        ensureProfileValue(
          envelope,
          normalize,
          profileId,
          seedFromPrimary,
          persistMissingProfile,
          persistCurrentEnvelope
        )
      );
    },

    get() {
      return this.getForProfile(normalizeProfileId());
    },

    replaceForProfile(profileId, nextValue, { silentSync = false } = {}) {
      const envelope = currentEnvelope();
      const normalizedProfileId = normalizeProfileId(profileId);
      envelope.profiles[normalizedProfileId] = normalize(cloneValue(nextValue) || {});
      persistCurrentEnvelope(envelope);
      if (!silentSync) {
        queueProfileSettingsCloudSync(normalizedProfileId);
      }
      return cloneValue(envelope.profiles[normalizedProfileId]);
    },

    setForProfile(profileId, partial, { silentSync = false } = {}) {
      const current = this.getForProfile(profileId);
      return this.replaceForProfile(profileId, mergeValues(current, partial), { silentSync });
    },

    set(partial, options = {}) {
      return this.setForProfile(normalizeProfileId(options.profileId), partial, options);
    },

    clearProfile(profileId, { silentSync = false } = {}) {
      const envelope = currentEnvelope();
      const normalizedProfileId = normalizeProfileId(profileId);
      delete envelope.profiles[normalizedProfileId];
      persistCurrentEnvelope(envelope);
      if (!silentSync) {
        queueProfileSettingsCloudSync(normalizedProfileId);
      }
    },

    clearProfileData(profileId) {
      this.clearProfile(profileId, { silentSync: true });
      return flushStorage();
    }
  };
}
