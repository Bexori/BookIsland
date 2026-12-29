/** Service endpoints owned by this installation; upstream hosting is not a fallback. */
export function isUpstreamService(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.hostname === 'jiangshu.ai' || u.hostname.endsWith('.jiangshu.ai')
      || (u.hostname === 'gitcode.com' && /^\/langgpt\/LightRead(?:\/|$)/i.test(u.pathname))
  } catch { return false }
}
export function serviceUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  try {
    const u = new URL(raw.trim())
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    if (u.username || u.password || u.search || u.hash || isUpstreamService(u.href)) return ''
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return ''
    return u.href.replace(/\/+$/, '')
  } catch { return '' }
}
export function assertIndependentService(url: string): void {
  if (isUpstreamService(url)) throw new Error('BookIsland does not use the original project’s hosted services. Configure your own service.')
}
