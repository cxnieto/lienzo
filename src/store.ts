import type { Saved } from './engine/files'

const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('lienzo', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('work')
  r.onsuccess = () => ok(r.result)
  r.onerror = () => no(r.error)
})

export interface Kept extends Saved { at: number; name: string; thumb?: Blob }
export type Recent = Pick<Kept, 'at' | 'name' | 'thumb'> & { key: string }

const MOST = 8

/** One database session that ends when everything asked of it is written. */
async function using<T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((ok, no) => {
      const tx = db.transaction('work', mode)
      const r = job(tx.objectStore('work'))
      tx.oncomplete = () => ok(r?.result as T)
      tx.onerror = tx.onabort = () => no(tx.error)
    })
  } finally { db.close() }
}

/** The list is kept apart, so the start page does not read every photo to show it. */
const list = async () => (await using<Recent[] | undefined>('readonly', s => s.get('recents'))) ?? []

export async function recents(): Promise<Recent[]> {
  const old = await using<Kept | undefined>('readonly', s => s.get('last'))
  // Before there was a list, only the last work was kept.
  if (old) { await keep('first', old); await using('readwrite', s => { s.delete('last') }) }
  return list()
}

export async function keep(key: string, work: Kept) {
  const all = [{ key, at: work.at, name: work.name, thumb: work.thumb }, ...(await list()).filter(r => r.key !== key)].sort((a, b) => b.at - a.at)
  await using('readwrite', s => {
    s.put(work, `work ${key}`)
    s.put(all.slice(0, MOST), 'recents')
    for (const r of all.slice(MOST)) s.delete(`work ${r.key}`)
  })
}

export const load = (key: string) => using<Kept | undefined>('readonly', s => s.get(`work ${key}`))

export async function forget(key: string) {
  const rest = (await list()).filter(r => r.key !== key)
  await using('readwrite', s => { s.put(rest, 'recents'); s.delete(`work ${key}`) })
}
