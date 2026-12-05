// Persistent timelines. A save is the complete SimState; loading one and playing on is a branch of that world.
// Everything is kept in this browser's IndexedDB, on this device. Nothing is sent anywhere.
// This file runs both on the page and inside the simulation worker, so it must not touch the DOM.
import type { SimState } from './sim/core/state';

export interface SaveMeta {
  id: string;
  name: string;
  seed: number;
  year: number;
  pop: number;
  savedAt: number;
  /** True for the copy the game keeps by itself of a world being played, so the player can come back to it. */
  auto?: boolean;
  scenario?: string;
  /** Where the player was looking. */
  cam?: { x: number; y: number; zoom: number; yaw: number; pitch: number };
}
export interface SaveRecord extends SaveMeta { state: SimState }

const metaOf = ({ id, name, seed, year, pop, savedAt, auto, scenario, cam }: SaveMeta): SaveMeta => ({ id, name, seed, year, pop, savedAt, auto, scenario, cam });

/** Two stores: `saves` holds whole worlds, `meta` holds one small line per save so that listing them never loads a world. */
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('eden', 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      const saves = d.objectStoreNames.contains('saves') ? req.transaction!.objectStore('saves') : d.createObjectStore('saves', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) {
        const meta = d.createObjectStore('meta', { keyPath: 'id' });
        // Saves written before the list was kept apart: copy their headers across.
        saves.openCursor().onsuccess = (e) => {
          const cur = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
          if (!cur) return;
          meta.put(metaOf(cur.value as SaveRecord));
          cur.continue();
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | null): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const t = d.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => { resolve(req ? req.result : (undefined as T)); d.close(); };
    t.onerror = t.onabort = () => { reject(t.error); d.close(); };
  }));
}

export const putSave = (rec: SaveRecord) => run(['saves', 'meta'], 'readwrite', (t) => { t.objectStore('meta').put(metaOf(rec)); return t.objectStore('saves').put(rec); });
export const getSave = (id: string) => run<SaveRecord | undefined>(['saves'], 'readonly', (t) => t.objectStore('saves').get(id));
export const deleteSave = (id: string) => run(['saves', 'meta'], 'readwrite', (t) => { t.objectStore('meta').delete(id); return t.objectStore('saves').delete(id); });
export async function listSaves(): Promise<SaveMeta[]> {
  const all = await run<SaveMeta[]>(['meta'], 'readonly', (t) => t.objectStore('meta').getAll());
  return all.sort((a, b) => b.savedAt - a.savedAt);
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
