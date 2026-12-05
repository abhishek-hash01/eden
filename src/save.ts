// Persistent timelines. A save is the complete SimState; loading one and playing on is a branch of that world.
import type { SimState } from './sim/core/state';

export interface SaveMeta { id: string; name: string; seed: number; year: number; pop: number; savedAt: number }
interface SaveRecord extends SaveMeta { state: SimState }

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('eden', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('saves', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const req = fn(d.transaction('saves', mode).objectStore('saves'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

export const putSave = (rec: SaveRecord) => tx('readwrite', (s) => s.put(rec));
export const getSave = (id: string) => tx<SaveRecord | undefined>('readonly', (s) => s.get(id));
export const deleteSave = (id: string) => tx('readwrite', (s) => s.delete(id));
export async function listSaves(): Promise<SaveMeta[]> {
  const all = await tx<SaveRecord[]>('readonly', (s) => s.getAll());
  return all.map(({ id, name, seed, year, pop, savedAt }) => ({ id, name, seed, year, pop, savedAt })).sort((a, b) => b.savedAt - a.savedAt);
}

// ---- file export / import: JSON with typed arrays and Maps tagged ----
const TYPED: Record<string, { new(buf: ArrayBuffer): ArrayBufferView }> = { Float32Array, Uint8Array, Uint16Array, Int32Array, Uint32Array };

function b64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export function encodeState(state: SimState): string {
  return JSON.stringify(state, (_k, v) => {
    if (v instanceof Map) return { __map: [...v.entries()] };
    if (ArrayBuffer.isView(v)) return { __ta: v.constructor.name, d: b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
    return v;
  });
}

export function decodeState(text: string): SimState {
  return JSON.parse(text, (_k, v) => {
    if (v && typeof v === 'object') {
      if (Array.isArray(v.__map)) return new Map(v.__map);
      if (typeof v.__ta === 'string' && TYPED[v.__ta]) {
        const bin = atob(v.d);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TYPED[v.__ta](bytes.buffer);
      }
    }
    return v;
  }) as SimState;
}
