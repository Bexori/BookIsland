import { comicPageOrder } from './comicOrder.ts'
type BookOpener<T> = (file: File) => Promise<T>

/**
 * Some mobile document providers fail random reads of a selected File. Retry the
 * ZIP directory read against an owned in-memory copy, without repairing or accepting
 * genuinely truncated archives. Keep the normal path lazy for large books.
 */
export async function openBookWithFileFallback<T>(file: File, openBook: BookOpener<T>): Promise<T> {
  try {
    return await openBook(file)
  } catch (error) {
    if (!(error instanceof Error) || !/^(?:End of central directory|Central directory header) not found$/i.test(error.message)) throw error
    const buffer = await file.arrayBuffer()
    if (buffer.byteLength !== file.size) throw error
    const copy = new File([buffer], file.name, { type: file.type, lastModified: file.lastModified })
    return await openBook(copy)
  }
}

/** Shared opening path for metadata import and the reader. */
export async function makeFoliateBook(file: File) {
  const { makeBook } = await import('foliate-js/view.js')
  const book = await openBookWithFileFallback(file, makeBook)
  // CBR reaches this path after conversion to CBZ. Preserve the adapter's section IDs.
  if (book.rendition?.layout === 'pre-paginated' && /\.cbz$/i.test(file.name)) {
    const CFI = await import('foliate-js/epubcfi.js')
    const names = book.sections.map((section: any) => section.id as string)
    // Legacy CFI numbers refer to case-sensitive lexical image order. Keep those
    // identifiers stable while changing only display order; newly supported names follow.
    const legacy: string[] = book.legacyComicIds ?? names.filter((name: string) => /\.(jpg|jpeg|png|gif|bmp|webp|svg|jxl|avif)$/.test(name)).sort()
    const legacyNames = new Set(legacy)
    const ids = [...legacy, ...names.filter((name: string) => !legacyNames.has(name)).sort()]
    const stable = new Map(ids.map((id: string, index: number) => [id, index]))
    for (const section of book.sections) section.cfi = CFI.fake.fromIndex(stable.get(section.id)!)
    book.sections.sort((a: any, b: any) => comicPageOrder(a.id, b.id))
    book.resolveCFI = (cfi: string) => {
      const parts = CFI.parse(cfi) as unknown[] & { parent?: unknown[] }
      const oldIndex = CFI.fake.toIndex((parts.parent ?? parts).shift())
      const id = ids[oldIndex]
      const index = book.sections.findIndex((section: any) => section.id === id)
      if (index < 0) throw new Error('Unknown comic page')
      return { index, anchor: (doc: Document) => CFI.toRange(doc, parts) }
    }
    book.toc?.sort((a: any, b: any) => comicPageOrder(a.href, b.href))
  }
  return book
}
