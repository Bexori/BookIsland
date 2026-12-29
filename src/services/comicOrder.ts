/** Natural ordering matches page numbers: 1, 2, 10; stable across devices/locales. */
export function comicPageOrder(a: string, b: string): number {
  const aa = a.toLowerCase().match(/\d+|\D+/g) ?? [], bb = b.toLowerCase().match(/\d+|\D+/g) ?? []
  for (let i = 0; i < Math.min(aa.length, bb.length); i++) {
    const x = aa[i]!, y = bb[i]!
    if (x === y) continue
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      const xx = x.replace(/^0+/, '') || '0', yy = y.replace(/^0+/, '') || '0'
      if (xx.length !== yy.length) return xx.length - yy.length
      if (xx !== yy) return xx < yy ? -1 : 1
    } else return x < y ? -1 : 1
  }
  return aa.length - bb.length || (a < b ? -1 : a > b ? 1 : 0)
}
