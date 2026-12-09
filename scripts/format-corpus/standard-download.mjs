/** Standard Ebooks serves a download landing page before its signed file URL. */
export function standardDownloadRedirect(url, html) {
  const source = new URL(url)
  if (source.protocol !== 'https:' || source.hostname !== 'standardebooks.org') return null
  const meta = html.match(/<meta\b[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"']+)/i)
  if (!meta) return null
  const target = new URL(meta[1].replaceAll('&amp;', '&').trim(), source)
  return target.origin === source.origin && target.pathname === source.pathname && target.href !== source.href ? target.href : null
}
