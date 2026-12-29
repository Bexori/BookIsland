/** Resolve CFI against the actual rendered document; stale CFI falls back to progress. */
export async function restoreReader(view: any, cfi: string, fraction: number) {
  fraction = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0
  let fallback: any
  try { fallback = view.resolveNavigation({ fraction }) } catch { /* let goToFraction resolve a valid section */ }
  let target: any
  try { target = cfi ? view.resolveNavigation(cfi) : null } catch { /* use progress */ }
  if (!target || !view.book?.sections?.[target.index]) return view.goToFraction(fraction)
  const anchor = target.anchor
  let invalid = false
  try { await view.renderer.goTo({
    ...target,
    anchor: (doc: Document) => {
      try {
        const range = typeof anchor === 'function' ? anchor(doc) : anchor
        if (range != null) return range
      } catch { /* node structure has changed */ }
      invalid = true
      // A section-relative progress anchor is safe even when the CFI is stale.
      return fallback?.index === target.index && typeof fallback.anchor !== 'function'
        ? fallback.anchor : 0
    },
  })
  } catch { invalid = true; await view.goToFraction(fraction); return }
  if (invalid && fallback?.index !== target.index) await view.goToFraction(fraction)
}

/** Keep the first document masked through font layout and the following paint frames. */
export async function waitForReaderPaint(view: any) {
  const fonts = (view?.renderer?.getContents?.() ?? []).map((c: any) => c.doc?.fonts?.ready).filter(Boolean)
  let fontTimer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.allSettled(fonts),
      new Promise<void>(resolve => { fontTimer = setTimeout(resolve, 1000) }),
    ])
  } finally { clearTimeout(fontTimer) }
  for (let i = 0; i < 2; i++) await new Promise<void>(resolve => {
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve() }, 150)
    const frame = requestAnimationFrame(() => { clearTimeout(timer); resolve() })
  })
}
