const DB_NAME = 'MeetingAssistantDB';
const STORE = 'recordings';

export interface MediaExport { base64: string; type: string }

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => { dbPromise = null; reject(req.error ?? new Error('IndexedDB unavailable')); };
  });
  return dbPromise;
}

const wrap = <T>(req: IDBRequest<T>) =>
  new Promise<T>((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

const tx = async (mode: IDBTransactionMode) => (await openDb()).transaction(STORE, mode);
const done = (t: IDBTransaction) =>
  new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });

export async function saveMediaBlob(id: string, blob: Blob): Promise<void> {
  const t = await tx('readwrite');
  t.objectStore(STORE).put(blob, id);
  await done(t);
}

export async function getMediaBlob(id: string): Promise<Blob | null> {
  return ((await wrap((await tx('readonly')).objectStore(STORE).get(id))) as Blob | undefined) ?? null;
}

export async function deleteMediaBlob(id: string): Promise<void> {
  const t = await tx('readwrite');
  t.objectStore(STORE).delete(id);
  await done(t);
}

export async function clearAllMediaBlobs(): Promise<void> {
  const t = await tx('readwrite');
  t.objectStore(STORE).clear();
  await done(t);
}

/** Ask the browser not to evict recordings under storage pressure. Call once on app start. */
export async function requestPersistentStorage(): Promise<boolean> {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}

const blobToBase64 = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] ?? '');
  r.onerror = () => rej(r.error);
  r.readAsDataURL(b);
});

/** Exports only the requested ids (or all). One blob in memory at a time to avoid tab crashes. */
export async function exportAllMedia(ids?: string[]): Promise<Record<string, MediaExport>> {
  const t = await tx('readonly');
  const keys = ids ?? ((await wrap(t.objectStore(STORE).getAllKeys())) as string[]);
  const out: Record<string, MediaExport> = {};
  for (const id of keys) {
    const blob = await getMediaBlob(id);
    if (blob) out[id] = { base64: await blobToBase64(blob), type: blob.type };
  }
  return out;
}

/** Decodes everything BEFORE opening the transaction: awaiting non-IDB work inside one auto-commits it. */
export async function importAllMedia(map: Record<string, MediaExport>): Promise<number> {
  const decoded = await Promise.all(Object.entries(map).map(async ([id, m]) =>
    [id, await (await fetch(`data:${m.type || 'application/octet-stream'};base64,${m.base64}`)).blob()] as const));
  const t = await tx('readwrite');
  const store = t.objectStore(STORE);
  decoded.forEach(([id, blob]) => store.put(blob, id));
  await done(t);
  return decoded.length;
}
