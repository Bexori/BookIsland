import { getStorage, type BookMeta } from '../storage'
import { isTextLike } from './format'
import { convertToEpub } from './textToEpub'
import { textViewForBook } from './plainText'
import { makeFoliateBook } from './foliateBook'
import { SentenceCursor, type CursorPos } from './readAloud'
import { useSettings } from '../stores/settings'
import { convertDocument, loadZhConverter } from './zhConvert'
import { sectionSizes } from './readerPages'
import type { ListenFeed } from './listenPlayer'
import * as CFI from 'foliate-js/epubcfi.js'
import { TOCProgress } from 'foliate-js/progress.js'

export interface SpokenPosition {
  key: string; index: number; pos: CursorPos; cfi: string
  text: string; chapter: string; chapterId: string; fraction: number
}

/** Owns parsed book documents only. No renderer, iframe or reader component is retained. */
export class ListenBookSource {
  readonly book: any
  readonly meta: BookMeta
  private docs = new Map<number, Promise<Document>>()
  private records = new Map<string, SpokenPosition>()
  private toc: any
  private closed = false
  private sizes: number[]
  private offsets = new WeakMap<Document, { nodes: WeakMap<Node, number>; total: number }>()

  constructor(book: any, meta: BookMeta) {
    this.book = book; this.meta = meta
    this.sizes = sectionSizes(book.sections)
    this.toc = new TOCProgress()
  }
  async init() {
    if (this.book.splitTOCHref && this.book.getTOCFragment) await this.toc.init({
      toc: this.book.toc ?? [], ids: this.book.sections.map((s: any) => s.id),
      splitHref: this.book.splitTOCHref.bind(this.book),
      getFragment: this.book.getTOCFragment.bind(this.book),
    })
  }
  async document(index: number): Promise<Document> {
    if (this.closed) throw new Error('Listening source closed')
    let pending = this.docs.get(index)
    if (!pending) {
      pending = Promise.resolve().then(() => this.book.sections[index].createDocument())
      this.docs.set(index, pending)
      if (this.docs.size > 3) this.docs.delete(this.docs.keys().next().value!)
      pending.catch(() => { if (this.docs.get(index) === pending) this.docs.delete(index) })
    }
    const doc = await pending
    if (this.closed) throw new Error('Listening source closed')
    const mode = useSettings().zhConvert
    convertDocument(doc, mode, mode === 'off' ? undefined : await loadZhConverter(mode))
    if (this.closed) throw new Error('Listening source closed')
    return doc
  }
  position(key: string) { return this.records.get(key) }
  private record(index: number, cursor: SentenceCursor): SpokenPosition {
    const pos = { ...cursor.pos }, range = cursor.current()!
    const key = index + ':' + pos.block + ':' + pos.sentence
    const doc = range.startContainer.ownerDocument!
    let offsets = this.offsets.get(doc)
    if (!offsets) {
      offsets = { nodes: new WeakMap(), total: 0 }
      const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, 4)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        offsets.nodes.set(n, offsets.total); offsets.total += n.textContent?.length ?? 0
      }
      this.offsets.set(doc, offsets)
    }
    const offset = (offsets.nodes.get(range.startContainer) ?? 0) + range.startOffset
    const total = this.sizes.reduce((a, b) => a + b, 0)
    const before = this.sizes.slice(0, index).reduce((a, b) => a + b, 0)
    const item = this.toc.getProgress(index, range)
    const cfi = CFI.joinIndir(this.book.sections[index].cfi ?? CFI.fake.fromIndex(index), CFI.fromRange(range))
    const record = { key, index, pos, cfi, text: cursor.text(),
      chapter: item?.label ?? this.meta.title,
      chapterId: item?.href ?? String(index),
      fraction: total ? (before + Math.min(1, offset / (offsets.total || 1)) * this.sizes[index]!) / total : 0 }
    this.records.set(key, record)
    if (this.records.size > 400) this.records.delete(this.records.keys().next().value!)
    return record
  }
  feed(startIndex: number, startPos: CursorPos | null): ListenFeed {
    let index = startIndex, cursor: SentenceCursor | null = null, fresh = false
    return { next: async () => {
      while (!this.closed && index < this.book.sections.length) {
        if (!cursor) {
          if (this.book.sections[index].linear === 'no' || !this.book.sections[index].createDocument) { index++; continue }
          cursor = new SentenceCursor(await this.document(index))
          if (startPos && index === startIndex) { cursor.pos = startPos; fresh = !!cursor.current() || cursor.first() }
          else fresh = cursor.first()
          startPos = null
          if (!fresh) { cursor = null; index++; continue }
        } else if (!fresh && !cursor.next()) { cursor = null; index++; continue }
        fresh = false
        const record = this.record(index, cursor)
        const paragraphEnd = cursor.pos.sentence === cursor.sentencesOf(cursor.pos.block).length - 1
        return { key: record.key, text: record.text, paragraphEnd, sectionEnd: paragraphEnd && !cursor.peek(1).length }
      }
      return null
    } }
  }
  async move(key: string, kind: 'sentence' | 'paragraph', dir: 1 | -1) {
    const [initial, block, sentence] = key.split(':').map(Number)
    let index = initial!
    let cursor = new SentenceCursor(await this.document(index))
    cursor.pos = { block: block!, sentence: sentence! }
    let moved = kind === 'sentence' ? (dir > 0 ? cursor.next() : cursor.prev()) : (dir > 0 ? cursor.nextBlock() : cursor.prevBlock())
    for (let i = index + dir; !moved && i >= 0 && i < this.book.sections.length; i += dir) {
      if (this.book.sections[i].linear === 'no' || !this.book.sections[i].createDocument) continue
      cursor = new SentenceCursor(await this.document(i))
      moved = dir > 0 ? cursor.first() : cursor.last()
      if (moved && dir < 0 && kind === 'paragraph') {
        cursor.pos = { block: cursor.pos.block, sentence: 0 }
        moved = !!cursor.current()
      }
      if (moved) index = i
    }
    return moved ? this.record(index, cursor) : null
  }
  close() {
    if (this.closed) return
    this.closed = true; this.docs.clear(); this.records.clear()
    this.book.destroy?.()
  }
}

export async function openListenBook(bookId: string) {
  const storage = await getStorage()
  const meta = await storage.getBook(bookId)
  if (!meta) throw new Error('Book not found')
  let file: File
  if (isTextLike(meta.format)) {
    const native = meta.format === 'txt' && textViewForBook(meta.fileName) === 'prose' ? await storage.getTextEpub?.(bookId) : undefined
    const epub = native ?? (await convertToEpub(await storage.getBookFile(bookId), meta.fileName, meta.format as 'txt' | 'md' | 'html')).epub
    file = new File([epub], meta.title + '.epub', { type: 'application/epub+zip' })
  } else file = new File([await storage.getBookFile(bookId)], meta.fileName)
  const book = await makeFoliateBook(file)
  const source = new ListenBookSource(book, meta)
  try {
    if (book.rendition?.layout === 'pre-paginated') throw new Error('Fixed layout does not support listening')
    await source.init()
    return source
  } catch (error) { source.close(); throw error }
}
