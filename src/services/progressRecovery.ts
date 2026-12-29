import type { BookMeta, LibraryStorage } from '../storage/types.ts'
export interface SavedProgress { location: string; progress: number; lastReadAt: number }
const prefix = 'bookisland-progress-journal:'
const recent = new Map<string, SavedProgress>()
export const recentProgress = (id: string) => recent.get(id)
export function readProgressJournal(id: string): SavedProgress | null {
  try {
    const p = JSON.parse(localStorage.getItem(prefix + id) ?? 'null')
    return p && typeof p.location === 'string' && p.location.length > 0 && p.location.length < 16384
      && Number.isFinite(p.progress) && p.progress >= 0 && p.progress <= 1
      && Number.isFinite(p.lastReadAt) && p.lastReadAt > 0 ? p : null
  } catch { return null }
}
export function journalProgress(id: string, location: string, progress: number): SavedProgress | null {
  if (!location || !Number.isFinite(progress)) return null
  const patch = { location, progress: Math.min(1, Math.max(0, progress)), lastReadAt: Math.max(Date.now(), (readProgressJournal(id)?.lastReadAt ?? 0) + 1, (recent.get(id)?.lastReadAt ?? 0) + 1) }
  recent.set(id, patch)
  try { localStorage.setItem(prefix + id, JSON.stringify(patch)) } catch { /* Normal storage still works if the journal quota is exhausted. */ }
  return patch
}
export function forgetProgressJournal(id: string, at?: number) {
  if (at === undefined) recent.delete(id)
  try { if (at === undefined || readProgressJournal(id)?.lastReadAt === at) localStorage.removeItem(prefix + id) } catch { /* unavailable */ }
}
export function recoverBookProgress(book: BookMeta) {
  const patch = readProgressJournal(book.id)
  if (patch && patch.lastReadAt > (book.lastReadAt ?? 0)) Object.assign(book, patch)
  return book
}
const writes = new Map<string, Promise<void>>()
/** Order disk writes and retain the journal until its exact update has committed. */
export function persistProgress(storage: Pick<LibraryStorage, 'getBook' | 'updateBook'>, id: string, patch: SavedProgress) {
  const task = (writes.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const book = await storage.getBook(id)
    if (!book) { forgetProgressJournal(id, patch.lastReadAt); return }
    if ((book.lastReadAt ?? 0) <= patch.lastReadAt) await storage.updateBook(id, patch)
    forgetProgressJournal(id, patch.lastReadAt)
  })
  writes.set(id, task)
  void task.finally(() => { if (writes.get(id) === task) writes.delete(id) }).catch(() => {})
  return task
}

/** Explicit restore waits for pending reader writes before applying the selected snapshot. */
export async function drainProgressWrites() { await Promise.allSettled([...writes.values()]) }
