import type { BookMeta } from '../storage/types.ts'
export type ReadingStatus = 'unread' | 'reading' | 'finished'
export function bookStatus(book: Pick<BookMeta, 'readingStatus' | 'progress' | 'lastReadAt'>): ReadingStatus {
  if (['unread', 'reading', 'finished'].includes(book.readingStatus ?? '')) return book.readingStatus as ReadingStatus
  if ((book.progress ?? 0) >= .99) return 'finished'
  return book.lastReadAt || (book.progress ?? 0) > 0 ? 'reading' : 'unread'
}
