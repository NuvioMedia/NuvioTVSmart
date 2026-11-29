import { LocalStoreBackup } from "./localStoreBackup.js";

let storageRevision = 0;
const revisions = new Map();
let clearRevision = 0;

function bumpRevision(key) {
  revisions.set(key, ++storageRevision);
}

LocalStoreBackup.setOnKeyRestored(bumpRevision);

export const LocalStore = {
  revision(key) {
    return revisions.get(key) || clearRevision;
  },
  get(key, defaultValue = null) {
    try {
      const value = localStorage.getItem(key);
      return value !== null ? JSON.parse(value) : defaultValue;
    } catch (e) {
      console.error("LocalStore get error:", e);
      return defaultValue;
    }
  },

  set(key, value) {
    try {
      const rawValue = JSON.stringify(value);
      localStorage.setItem(key, rawValue);
      revisions.set(key, ++storageRevision);
      if (typeof rawValue === "string") {
        LocalStoreBackup.scheduleSet(key, rawValue);
      }
    } catch (e) {
      console.error("LocalStore set error:", e);
    }
  },

  remove(key) {
    localStorage.removeItem(key);
    revisions.set(key, ++storageRevision);
    LocalStoreBackup.remove(key);
  },

  clear() {
    localStorage.clear();
    revisions.clear();
    clearRevision = ++storageRevision;
    LocalStoreBackup.clear();
  }
};
