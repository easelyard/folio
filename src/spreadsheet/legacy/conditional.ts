import type { Cell } from '../../api.js'
import type { Binary } from '../../container/binary.js'
import { colorScale, type ScaleStop } from '../gradient.js'
import type { WorkbookColor } from './colors.js'

function range(p: Binary, at: number) {
  const top = p.u16(at),
    bottom = p.u16(at + 2),
    left = p.u16(at + 4),
    right = p.u16(at + 6)
  if (top <= bottom && left <= right && right < 256) return { top, bottom, left, right }
}
type Range = NonNullable<ReturnType<typeof range>>

// MS-XLS §2.4.57. Only the directly following CF12s own this SqRefU.
function group(p: Binary) {
  if (
    p.length < 26 ||
    p.u16(0) !== 0x879 ||
    !(p.u16(2) & 1) ||
    p.u32(4) !== p.u32(16) ||
    p.u32(8) !== p.u32(20)
  )
    return
  const remaining = p.u16(12),
    bound = range(p, 16),
    count = p.u16(24)
  if (!remaining || !bound || !count || count > 1026 || 26 + 8 * count !== p.length) return
  const ranges: Range[] = []
  for (let i = 0; i < count; i++) {
    const r = range(p, 26 + i * 8)
    if (
      !r ||
      r.top < bound.top ||
      r.bottom > bound.bottom ||
      r.left < bound.left ||
      r.right > bound.right
    )
      return
    ranges.push(r)
  }
  return { remaining, ranges }
}

// CF12 with empty DXFN12 and no activity expression. A literal PtgBool
// TRUE is also unconditional. Never interpret formula instructions.
function gradient(p: Binary, color: WorkbookColor) {
  if (
    p.length < 54 ||
    p.u16(0) !== 0x87a ||
    p.u16(2) & 1 ||
    p.u8(12) !== 3 ||
    p.u32(14) ||
    p.u32(18)
  )
    return
  const active = p.u16(24)
  if (active && !(active === 2 && p.u16(26) === 0x011d)) return
  const flags = 26 + active
  if (flags + 28 > p.length || p.u8(flags) & 2 || p.u16(flags + 3) !== 2 || p.u8(flags + 5) !== 16)
    return
  const priority = p.u16(flags + 1)
  let at = flags + 22
  const count = p.u8(at + 3),
    options = p.u8(at + 5)
  if ((count !== 2 && count !== 3) || p.u8(at + 4) !== count || !(options & 2)) return
  at += 6
  const controls: ScaleStop[] = [],
    colors: string[] = []
  for (let i = 0; i < count; i++) {
    if (at + 3 > p.length) return
    const kind = p.u8(at),
      bytes = p.u16(at + 1)
    const type = ['', 'num', 'min', 'max', 'percent', 'percentile'][kind]
    if (!type || bytes) return
    at += 3
    let value = 0
    if (kind !== 2 && kind !== 3) {
      if (at + 8 > p.length) return
      value = p.double(at)
      if (!Number.isFinite(value) || (kind >= 4 && (value <= 0 || value >= 100))) return
      at += 8
    }
    if (at + 8 > p.length || p.double(at) !== i / (count - 1)) return
    controls.push({ type, value })
    at += 8
  }
  if (at + count * 24 !== p.length) return
  for (let i = 0; i < count; i++, at += 24) {
    if (p.double(at) !== i / (count - 1)) return
    const type = p.u32(at + 8),
      value = p.u32(at + 12)
    if (type === 3 && value >= 11) return
    const rgb = color(type, value, p.double(at + 16))
    if (!rgb) return
    colors.push(rgb)
  }
  return { priority, controls, colors, clamp: !!(options & 1) }
}

type Rule = NonNullable<ReturnType<typeof gradient>> & { ranges: Range[] }
export class ConditionalFills {
  private pending: ReturnType<typeof group>
  private rules: Rule[] = []
  private rangeBudget = 65536
  private originals = new WeakMap<Cell, number>()
  constructor(private color: WorkbookColor) {}
  remember(cell: Cell, raw: number) {
    if (!cell.text || Number(cell.text) !== raw) this.originals.set(cell, raw)
  }
  record(type: number, p: Binary) {
    if (type === 0x879) {
      this.pending = this.rangeBudget > 0 ? group(p) : undefined
      if (this.pending && (this.rangeBudget -= this.pending.ranges.length) < 0)
        this.pending = undefined
    } else if (type === 0x87a && this.pending) {
      const { ranges } = this.pending
      if (--this.pending.remaining === 0) this.pending = undefined
      if (this.rules.length >= 4096) return
      const rule = gradient(p, this.color)
      if (rule) this.rules.push({ ...rule, ranges })
    } else this.pending = undefined
  }
  apply(cells: Map<number, Cell>, budget: number) {
    // Traverse only stored numeric cells. Multiple ranges can overlap;
    // each value contributes once to the rule's percentile distribution.
    const filled = new Set<Cell>()
    this.rules.sort((a, b) => a.priority - b.priority)
    for (const rule of this.rules) {
      if ((budget -= rule.ranges.length * cells.size) < 0) break
      const selected: { cell: Cell; value: number }[] = []
      for (const [key, cell] of cells) {
        if (!cell.numberKind) continue
        const row = key >>> 8,
          col = key & 255
        if (
          rule.ranges.some(
            (r) => r.top <= row && row <= r.bottom && r.left <= col && col <= r.right,
          )
        )
          selected.push({ cell, value: this.originals.get(cell) ?? Number(cell.text) })
      }
      const sorted = selected.map((s) => s.value).sort((a, b) => a - b)
      const paint = colorScale(sorted, rule.controls, rule.colors, rule.clamp)
      if (!paint) continue
      for (const { cell, value } of selected) {
        if (filled.has(cell)) continue
        const backgroundColor = paint(value)
        if (backgroundColor) {
          cell.style = { ...cell.style, backgroundColor }
          filled.add(cell)
        }
      }
    }
    return budget
  }
}
