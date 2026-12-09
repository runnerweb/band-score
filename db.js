/* 기기 안 저장소 (IndexedDB). 쓸 수 없는 브라우저에서는 메모리에 임시 저장한다. */
const DB = (() => {
  'use strict';
  const STORES = ['songs', 'files', 'sets', 'ink', 'kv', 'audio', 'events', 'rsvps'];
  const KEYPATH = { songs: 'id', sets: 'id', events: 'id' };
  let dbp = null;
  let mem = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open('band-score', 2); } catch (e) { return rej(e); }
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, KEYPATH[s] ? { keyPath: KEYPATH[s] } : undefined);
      };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); }; // 닫힌 연결을 계속 쓰지 않게
      r.onerror = () => rej(r.error);
      r.onblocked = () => console.warn('예전 버전 탭이 열려 있어 저장소 업그레이드를 기다리는 중');
    }).catch(err => {
      console.warn('IndexedDB 사용 불가, 메모리 저장으로 동작', err);
      mem = Object.fromEntries(STORES.map(s => [s, new Map()]));
      return null;
    });
    return dbp;
  }

  async function run(store, mode, fn) {
    const d = await open();
    if (!d) return fn(null);
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      let out;
      const r = fn(t.objectStore(store));
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('aborted'));
    });
  }

  const memKey = (store, v, k) => k !== undefined ? k : v[KEYPATH[store]];

  return {
    get: (s, k) => run(s, 'readonly', st => st ? st.get(k) : void 0).then(v => mem ? mem[s].get(k) : v),
    all: (s) => run(s, 'readonly', st => st ? st.getAll() : void 0).then(v => mem ? [...mem[s].values()] : v || []),
    put: (s, v, k) => run(s, 'readwrite', st => {
      if (!st) { mem[s].set(memKey(s, v, k), v); return; }
      return k === undefined ? st.put(v) : st.put(v, k);
    }),
    del: (s, k) => run(s, 'readwrite', st => { if (!st) { mem[s].delete(k); return; } return st.delete(k); }),
    clear: (s) => run(s, 'readwrite', st => { if (!st) { mem[s].clear(); return; } return st.clear(); }),
    isMemory: () => !!mem,
  };
})();
