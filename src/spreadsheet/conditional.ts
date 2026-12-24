import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import type { Cell } from '../api.js'

export interface Value {
  row: number
  col: number
  cell: Cell
  raw: number | string
}

function matches(op: string | undefined, raw: number | string, inputs: string[]) {
  const [a, b] = inputs.map((s) => (/^".*"$/.test(s) ? s.slice(1, -1) : Number(s)))
  if (a == null || Number.isNaN(a)) return false
  switch (op) {
    case 'equal':
      return raw === a
    case 'notEqual':
      return raw !== a
    case 'lessThan':
      return raw < a
    case 'greaterThan':
      return raw > a
    case 'lessThanOrEqual':
      return raw <= a
    case 'greaterThanOrEqual':
      return raw >= a
    case 'between':
      return raw >= a && raw <= b
    case 'notBetween':
      return raw < a || raw > b
    default:
      return false
  }
}

function threshold(n: Element, data: number[]) {
  const first = data[0],
    last = data[data.length - 1]
  const percent = Math.max(0, Math.min(1, num(n, 'val') / 100))
  switch (attr(n, 'type')) {
    case 'min':
      return first
    case 'max':
      return last
    case 'num':
      return num(n, 'val')
    case 'percent':
      return first + percent * (last - first)
    case 'percentile': {
      const index = percent * (data.length - 1)
      const low = data[Math.floor(index)]
      return low + (index % 1) * (data[Math.ceil(index)] - low)
    }
    default:
      return NaN
  }
}

function blend(a: string, b: string, t: number) {
  const amount = Math.min(1, Math.max(0, t))
  const rgb = [1, 3, 5].map((i) => {
    const x = parseInt(a.slice(i, i + 2), 16),
      y = parseInt(b.slice(i, i + 2), 16)
    return Math.round(x + (y - x) * amount)
      .toString(16)
      .padStart(2, '0')
  })
  return '#' + rgb.join('')
}

type Address = { row: number; col: number }

export function conditional(
  root: Element,
  values: Value[],
  position: (address: string) => Address | undefined,
  dxfs: Element[],
  color: (n: NodeRef) => string | undefined,
) {
  const rules = children(root, 'conditionalFormatting').flatMap((group) =>
    children(group, 'cfRule').map((rule) => ({ group, rule })),
  )
  rules.sort((a, b) => num(a.rule, 'priority') - num(b.rule, 'priority'))
  const patches = new Map<Cell, Partial<CSSStyleDeclaration>>()
  const stopped = new Set<Cell>()
  let budget = 10_000_000
  for (const { group, rule } of rules) {
    const type = attr(rule, 'type')
    if (type !== 'cellIs' && type !== 'colorScale') continue
    const ranges = (attr(group, 'sqref') ?? '').split(/\s+/).map((s) => s.split(':').map(position))
    // Work over stored cells only. A rule may address an entire million-row column.
    budget -= ranges.length * Math.max(1, values.length)
    if (budget < 0) break
    const selection = values.filter(({ row, col }) =>
      ranges.some(
        ([a, b = a]) => a && b && a.row <= row && row <= b.row && a.col <= col && col <= b.col,
      ),
    )
    const update = (cell: Cell, style: Partial<CSSStyleDeclaration>) => {
      if (stopped.has(cell)) return
      patches.set(cell, { ...style, ...patches.get(cell) })
      if (yes(attr(rule, 'stopIfTrue'))) stopped.add(cell)
    }
    if (type === 'cellIs') {
      const dxf = dxfs[num(rule, 'dxfId', -1)]
      const pattern = get(dxf, 'fill', 'patternFill')
      const bg = color(get(pattern, 'bgColor')) ?? color(get(pattern, 'fgColor'))
      const ink = color(get(dxf, 'font', 'color'))
      const style: Partial<CSSStyleDeclaration> = {}
      if (bg) style.backgroundColor = bg
      if (ink) style.color = ink
      if (get(dxf, 'font', 'b')) style.fontWeight = 'bold'
      const inputs = children(rule, 'formula').map((n) => n.textContent?.trim() ?? '')
      for (const { cell, raw } of selection)
        if (matches(attr(rule, 'operator'), raw, inputs)) update(cell, style)
    } else {
      const scale = get(rule, 'colorScale')
      const colors = children(scale, 'color').map(color)
      const sorted = selection
        .map((v) => v.raw)
        .filter((v) => typeof v === 'number')
        .sort((a, b) => a - b)
      if (!sorted.length || ![2, 3].includes(colors.length)) continue
      const stops = children(scale, 'cfvo').map((n) => threshold(n, sorted))
      if (stops.length !== colors.length || !stops.every(Number.isFinite)) continue
      for (const { cell, raw } of selection) {
        if (typeof raw !== 'number') continue
        const i = colors.length === 3 && raw > stops[1] ? 1 : 0
        const a = colors[i],
          b = colors[i + 1]
        const fraction = (raw - stops[i]) / (stops[i + 1] - stops[i] || 1)
        if (a && b) update(cell, { backgroundColor: blend(a, b, fraction) })
      }
    }
  }
  for (const [cell, patch] of patches) cell.style = { ...cell.style, ...patch }
}
