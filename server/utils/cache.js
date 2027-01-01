class TTLCache {
  constructor({ ttlMs = 30 * 60 * 1000, maxEntries = 500 } = {}) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  static keyFor(lat, lng, precision = 3) {
    return `${Number(lat).toFixed(precision)},${Number(lng).toFixed(precision)}`;
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) return undefined;
    return entry.value;
  }

  getStale(key) {
    return this.store.get(key)?.value;
  }

  set(key, value) {
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    this.prune();
  }

  // Expired entries stay until the size limit pushes them out, so getStale can still serve them.
  prune() {
    while (this.store.size > this.maxEntries) {
      this.store.delete(this.store.keys().next().value);
    }
  }

  get size() {
    return this.store.size;
  }
}

module.exports = TTLCache;
