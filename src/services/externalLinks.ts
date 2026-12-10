/** Ordinary web links are independent of the installer trust policy. */
export async function openExternal(link: string): Promise<void> {
  const url = new URL(link)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported web link')
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url.href)
  } else {
    const tab = window.open(url.href, '_blank', 'noopener,noreferrer')
    if (tab) tab.opener = null
  }
}
