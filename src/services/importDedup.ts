import type { LibraryStorage } from '../storage/types.ts'
import type { SyncStore } from './sync/baseline.ts'
import { sha256Blob } from './sync/hash.ts'
/** Content identity, never title identity. Reuses the sync hash cache for existing books. */
export async function findImportedBook(storage: LibraryStorage, cache: Pick<SyncStore, 'getHashes' | 'setHash'>, hash: string) {
  const hashes = await cache.getHashes().catch(() => new Map<string, string>())
  for (const book of await storage.listBooks()) {
    let existing = book.cloudHash || hashes.get(book.id)
    if (!existing) {
      try {
        existing = storage.hashBookFile ? await storage.hashBookFile(book.id) : await sha256Blob(await storage.getBookFile(book.id))
      } catch (error) {
        // A missing/damaged old file must not prevent importing other readable books.
        console.warn('[import duplicate check]', book.id, error)
        continue
      }
      await cache.setHash(book.id, existing).catch(error => console.warn('[import hash cache]', error))
    }
    if (existing === hash) return book
  }
}
/** Serialize check + insert so simultaneous imports cannot both pass the duplicate check. */
export function createImportQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(run: () => Promise<T>): Promise<T> => {
    const task = tail.then(run)
    tail = task.catch(() => {})
    return task
  }
}
