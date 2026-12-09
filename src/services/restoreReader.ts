/** Resolve CFI against the actual rendered document; stale CFI falls back to progress. */
export async function restoreReader(view: any, cfi: string, fraction: number) {
  const fallback = view.resolveNavigation({ fraction })
  let target: any
  try { target = cfi ? view.resolveNavigation(cfi) : null } catch { /* use progress */ }
  if (!target || !view.book?.sections?.[target.index]) return view.goToFraction(fraction)
  const anchor = target.anchor
  let invalid = false
  await view.renderer.goTo({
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
  if (invalid && fallback?.index !== target.index) await view.goToFraction(fraction)
}
