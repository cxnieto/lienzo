import type { Saved } from './engine/files'

const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('lienzo', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('work')
  r.onsuccess = () => ok(r.result)
  r.onerror = () => no(r.error)
})

export interface Kept extends Saved { at: number; name: string; thumb?: Blob }

export async function keep(work: Kept) {
  const db = await open()
  await new Promise<void>((ok, no) => { const tx = db.transaction('work', 'readwrite'); tx.objectStore('work').put(work, 'last'); tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error) })
  db.close()
}

export async function last(): Promise<Kept | undefined> {
  const db = await open()
  const out = await new Promise<Kept | undefined>((ok, no) => { const r = db.transaction('work').objectStore('work').get('last'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  db.close()
  return out
}
