/** Kindle comic templates rely on implicit absolute positioning under text-align:center.
 * Browsers put that image's LEFT edge at the static center, clipping half the page.
 * Fit only their full-page image; panel magnifiers and other fixed layouts keep author geometry.
 */
export function fitFixedMobiPage(doc: Document, format: string): number {
  if (!['mobi', 'azw', 'azw3'].includes(format)) return 0
  const images = Array.from(doc.querySelectorAll('div.fs img.singlePage'))
    .filter(img => !img.closest('.target-mag, .target-mag-parent'))
  if (!images.length) return 0
  for (const image of images) image.setAttribute('data-bookisland-fixed-page', '')
  if (!doc.getElementById('bookisland-fixed-mobi-page')) {
    const style = doc.createElement('style')
    style.id = 'bookisland-fixed-mobi-page'
    style.textContent = 'img[data-bookisland-fixed-page] { inset: 0 !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; margin: auto !important; object-fit: contain !important; }'
    ;(doc.head ?? doc.documentElement).append(style)
  }
  return images.length
}
