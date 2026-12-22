const stateMap = new Map();

export const RouteStateStore = {
  get(key) {
    if (!key) return null;
    return stateMap.has(key) ? stateMap.get(key) : null;
  },

  set(key, value) {
    if (!key) return;
    if (value == null) {
      stateMap.delete(key);
      return;
    }
    stateMap.set(key, value);
  },

  clear(key) {
    if (!key) return;
    stateMap.delete(key);
  },

  clearAll() {
    stateMap.clear();
  }
};
