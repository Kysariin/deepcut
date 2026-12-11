// answers from last.fm, deezer and reccobeats, kept between runs in indexeddb
// so digging the same playlist (or one that shares artists) again is quick.
// no indexeddb (node, a locked-down browser): everything still works, uncached

const DB = 'deepcut',
  STORE = 'http';
let opening;
const open = () =>
  (opening ??= new Promise(ok => {
    if (!globalThis.indexedDB) return ok(null);
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = r.onblocked = () => ok(null);
    } catch {
      ok(null);
    }
  }));

// how long an answer stays good: similar artists and tags change slowly, a
// song's key never does
const DAY = 864e5;
export const ttlOf = url =>
  url.includes('reccobeats')
    ? 90 * DAY
    : url.includes('deezer.com/track/')
      ? 60 * DAY
      : url.includes('ws.audioscrobbler.com')
        ? 14 * DAY
        : 14 * DAY;

export async function cacheGet(key) {
  const db = await open();
  if (!db) return undefined;
  return new Promise(ok => {
    try {
      const q = db.transaction(STORE).objectStore(STORE).get(key);
      q.onsuccess = () => {
        const v = q.result;
        ok(v && v.exp > Date.now() ? v.d : undefined);
      };
      q.onerror = () => ok(undefined);
    } catch {
      ok(undefined);
    }
  });
}

export async function cacheSet(key, d, ttl) {
  const db = await open();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite')
      .objectStore(STORE)
      .put({ d, exp: Date.now() + ttl }, key);
  } catch {}
}

export async function cacheClear() {
  const db = await open();
  if (!db) return;
  await new Promise(ok => {
    try {
      const t = db.transaction(STORE, 'readwrite');
      t.objectStore(STORE).clear();
      t.oncomplete = t.onerror = ok;
    } catch {
      ok();
    }
  });
}
