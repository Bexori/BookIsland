declare global {
  interface Window {
    BookIslandLifecycle?: { isForeground(): boolean }
  }
}

/** Android activity visibility is authoritative when WebView reports stale visibility. */
export function readingPageVisible(): boolean {
  if (document.hidden) return false
  return window.BookIslandLifecycle?.isForeground() ?? true
}
