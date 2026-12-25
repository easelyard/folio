import type { Cell, Picture, Sheet } from '../api.js'
import { position } from './grid.js'

// Resolve forward references after hidden and unavailable sheets have
// been omitted. Retain only a single address, never a URL or a range.
export class SheetLinks {
  private pending: { owner: Cell | Picture; name: string; row: number; col: number }[] = []

  add(owner: Cell | Picture, current: string, location?: string) {
    if (!location || location.length > 2084 || /[:/\\?*[\]\p{Cc}]/u.test(location)) return
    const match = /^#?(?:(?:'((?:[^']|'')+)'|([^'!#]+))!)?(\$?[a-z]{1,3}\$?[1-9]\d{0,6})$/i.exec(
      location,
    )
    if (!match) return
    const name = match[1]?.replaceAll("''", "'") ?? match[2] ?? current
    const address = position(match[3])
    if (address && name.length <= 2084) this.pending.push({ owner, name, ...address })
  }

  resolve(sheets: Sheet[]) {
    if (!this.pending.length) return
    const names = new Map(sheets.map((s, i) => [s.name.toUpperCase(), i]))
    for (const { owner, name, row, col } of this.pending) {
      const sheet = names.get(name.toUpperCase())
      if (sheet === undefined || !sheets[sheet].rowHeight(row) || !sheets[sheet].columnWidth(col))
        continue
      owner.target = { sheet, row, col }
    }
    this.pending.length = 0
  }
}
