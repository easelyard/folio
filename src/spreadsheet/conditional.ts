import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import type { Cell } from '../api.js'

export interface Value {
  row: number
  col: number
  cell: Cell
  raw: number | string
}

type Scalar = Value['raw']
function matches(op: string | undefined, raw: Scalar, [a, b]: Scalar[]) {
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

function numericValues(selection: Value[]) {
  return selection
    .map((v) => v.raw)
    .filter((v) => typeof v === 'number')
    .sort((a, b) => a - b)
}

// Only literal comparison operands and rule attributes are data. Never
// interpret the companion formula Excel writes for text conditions.
function predicate(
  rule: Element,
  type: string,
  selection: Value[],
): ((raw: Scalar) => boolean) | undefined {
  if (type === 'cellIs') {
    const op = attr(rule, 'operator')
    const inputs = children(rule, 'formula')
      .slice(0, 2)
      .map((n) => {
        const s = n.textContent?.trim() ?? ''
        if (s.length > 32769) return NaN
        if (/^"(?:[^"]|"")*"$/.test(s)) return s.slice(1, -1).replaceAll('""', '"')
        return s ? Number(s) : NaN
      })
    if ((op === 'between' || op === 'notBetween') && (inputs.length < 2 || Number.isNaN(inputs[1])))
      return
    return (raw) => matches(op, raw, inputs)
  }
  if (type === 'top10') {
    const rank = num(rule, 'rank')
    if (!Number.isInteger(rank) || rank < 1) return
    const sorted = numericValues(selection)
    if (!sorted.length) return
    const count = Math.min(
      sorted.length,
      yes(attr(rule, 'percent')) ? Math.ceil((sorted.length * rank) / 100) : rank,
    )
    const bottom = yes(attr(rule, 'bottom'))
    const cutoff = sorted[bottom ? count - 1 : sorted.length - count]
    return (raw) => typeof raw === 'number' && (bottom ? raw <= cutoff : raw >= cutoff)
  }
  if (type === 'duplicateValues' || type === 'uniqueValues') {
    const key = (raw: Scalar) => (typeof raw === 'string' ? raw.toUpperCase() : raw)
    const counts = new Map<Scalar, number>()
    for (const { raw } of selection) {
      const k = key(raw)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return (raw) => (counts.get(key(raw)) === 1) === (type === 'uniqueValues')
  }
  const needle = attr(rule, 'text')?.toUpperCase()
  if (!needle) return
  return (raw) => {
    if (typeof raw !== 'string') return false
    const value = raw.toUpperCase()
    switch (type) {
      case 'beginsWith':
        return value.startsWith(needle)
      case 'endsWith':
        return value.endsWith(needle)
      case 'notContainsText':
      case 'notContains':
        return !value.includes(needle)
      default:
        return value.includes(needle)
    }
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
  let budget = 10_000_000,
    characters = 64_000_000
  if (!values.length) return
  for (const { group, rule } of rules) {
    const type = attr(rule, 'type')
    if (
      !type ||
      ![
        'cellIs',
        'colorScale',
        'top10',
        'duplicateValues',
        'uniqueValues',
        'containsText',
        'notContainsText',
        'notContains',
        'beginsWith',
        'endsWith',
      ].includes(type)
    )
      continue
    const refs = attr(group, 'sqref') ?? ''
    if (refs.length > 1_000_000 || (characters -= refs.length) < 0) break
    const ranges = refs.split(/\s+/).map((s) => s.split(':', 2).map(position))
    // Work over stored cells only. A rule may address an entire million-row column.
    budget -= ranges.length * values.length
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
    if (type !== 'colorScale') {
      if (!selection.length) continue
      characters -= (attr(rule, 'text')?.length ?? 0) * selection.length
      for (const { raw } of selection) if (typeof raw === 'string') characters -= raw.length
      if (characters < 0) break
      const test = predicate(rule, type, selection)
      if (!test) continue
      const dxf = dxfs[num(rule, 'dxfId', -1)]
      const pattern = get(dxf, 'fill', 'patternFill')
      const bg = color(get(pattern, 'bgColor')) ?? color(get(pattern, 'fgColor'))
      const ink = color(get(dxf, 'font', 'color'))
      const style: Partial<CSSStyleDeclaration> = {}
      if (bg) style.backgroundColor = bg
      if (ink) style.color = ink
      const bold = get(dxf, 'font', 'b'),
        italic = get(dxf, 'font', 'i')
      if (bold) style.fontWeight = yes(attr(bold, 'val') ?? '1') ? 'bold' : 'normal'
      if (italic) style.fontStyle = yes(attr(italic, 'val') ?? '1') ? 'italic' : 'normal'
      for (const { cell, raw } of selection) if (test(raw)) update(cell, style)
    } else {
      const scale = get(rule, 'colorScale')
      const colors = children(scale, 'color').map(color)
      const sorted = numericValues(selection)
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
