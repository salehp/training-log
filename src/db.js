/* IndexedDB primary store with a localStorage mirror as belt-and-braces.
   Everything is fire-safe: failures return undefined/false, never throw. */

const DB = "trainlog";
const STORE = "kv";
let dbp = null;

function open() {
  if (!dbp)
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  return dbp;
}

export async function dbGet(key) {
  try {
    const d = await open();
    return await new Promise((res, rej) => {
      const q = d.transaction(STORE, "readonly").objectStore(STORE).get(key);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  } catch (e) {
    return undefined;
  }
}

export async function dbSet(key, value) {
  try {
    const d = await open();
    return await new Promise((res, rej) => {
      const t = d.transaction(STORE, "readwrite");
      const s = t.objectStore(STORE);
      if (value === null || value === undefined) s.delete(key);
      else s.put(value, key);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
    });
  } catch (e) {
    return false;
  }
}

export function lsGet(key) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : undefined;
  } catch (e) {
    return undefined;
  }
}

export function lsSet(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch (e) {}
}
