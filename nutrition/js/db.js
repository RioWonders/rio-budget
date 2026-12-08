// Small promise wrapper around IndexedDB. Everything the app records lives in
// this one on-device database; nothing is sent anywhere unless the user asks
// (food lookups, AI requests, or exporting a backup).

const DB_NAME = "rio-nutrition";
const DB_VERSION = 1;

let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("foods")) {
        const foods = db.createObjectStore("foods", { keyPath: "id" });
        foods.createIndex("barcode", "barcode", { unique: false });
        foods.createIndex("lastUsedAt", "lastUsedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("entries")) {
        db.createObjectStore("entries", { keyPath: "id" }).createIndex("date", "date", { unique: false });
      }
      if (!db.objectStoreNames.contains("water")) {
        db.createObjectStore("water", { keyPath: "id" }).createIndex("date", "date", { unique: false });
      }
      if (!db.objectStoreNames.contains("weights")) {
        db.createObjectStore("weights", { keyPath: "date" });
      }
      if (!db.objectStoreNames.contains("kv")) {
        db.createObjectStore("kv", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Database is open in another tab with an older version. Close other tabs and reload."));
  });
  return dbPromise;
}

function done(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = "readonly") {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export async function get(name, key) {
  return done((await store(name)).get(key));
}

export async function put(name, value) {
  await done((await store(name, "readwrite")).put(value));
  return value;
}

export async function del(name, key) {
  return done((await store(name, "readwrite")).delete(key));
}

export async function all(name) {
  return done((await store(name)).getAll());
}

export async function byIndex(name, index, query) {
  return done((await store(name)).index(index).getAll(query));
}

export async function byDateRange(name, startKey, endKey) {
  return byIndex(name, "date", IDBKeyRange.bound(startKey, endKey));
}

export async function clearAll() {
  const db = await open();
  const names = [...db.objectStoreNames];
  const tx = db.transaction(names, "readwrite");
  names.forEach((n) => tx.objectStore(n).clear());
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// Replace or merge many records in one transaction (used by backup import).
export async function bulkPut(name, values) {
  const db = await open();
  const tx = db.transaction(name, "readwrite");
  const s = tx.objectStore(name);
  values.forEach((v) => s.put(v));
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// ---- Key/value settings ----

export async function getSetting(key, fallback) {
  const row = await get("kv", key);
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  return put("kv", { key, value });
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// Ask the browser not to evict our data under storage pressure.
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* not supported */
  }
  return false;
}
