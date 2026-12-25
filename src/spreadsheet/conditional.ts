import { formatCellNumber } from '../render/numbers.js'
import type { styles } from './styles.js'
import { key, maxCols, maxRows, position, validIndex } from './grid.js'
import { barRule, iconRule } from './visualRules.js'
import { decorate, type Visual } from './visuals.js'
import { colorScale } from './gradient.js'
import { attr, children, get, num, yes } from '../container/package.js'
import type { Cell } from '../api.js'

export interface Value {
  row: number
  col: number
  cell: Cell
  raw: number | string
}

type Scalar = Value['raw']
type Address = { row: number; col: number }
type Test = (value: Value) => boolean

function matches(op: string | undefined, raw: Scalar, a?: Scalar, b?: Scalar) {
  if (a === undefined) return false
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
      return b !== undefined && raw >= a && raw <= b
    case 'notBetween':
      return b !== undefined && (raw < a || raw > b)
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

// Accept one literal or one local A1 address per operand. The first
// sqref origin stays fixed across disjoint areas and missing cells.
function comparison(
  rule: Element,
  origin: Address,
  read: (index: number) => Scalar | undefined,
): Test | undefined {
  const op = attr(rule, 'operator')
  const pair = op === 'between' || op === 'notBetween'
  const inputs = children(rule, 'formula')
  if (inputs.length !== (pair ? 2 : 1)) return
  const [first, second] = inputs.map((n) => {
    const s = n.textContent?.trim() ?? ''
    if (!s || s.length > 32769) return
    if (/^"(?:[^"]|"")*"$/.test(s)) {
      const text = s.slice(1, -1).replaceAll('""', '"')
      return () => text
    }
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) {
      const number = Number(s)
      return Number.isFinite(number) ? () => number : undefined
    }
    const ref = position(s)
    if (!ref) return
    const fixedRow = /\$\d/.test(s),
      fixedCol = s.startsWith('$')
    return ({ row, col }: Value) => {
      const r = ref.row + (fixedRow ? 0 : row - origin.row)
      const c = ref.col + (fixedCol ? 0 : col - origin.col)
      if (validIndex(r, maxRows) && validIndex(c, maxCols)) return read(key(r, c))
    }
  })
  if (!first || (pair && !second)) return
  return (v) => matches(op, v.raw, first(v), second?.(v))
}

// Aggregate the whole numeric selection, including cells stopped by
// higher-priority rules. Only painting is suppressed for those cells.
function average(rule: Element, selection: Value[]): Test | undefined {
  const above = yes(attr(rule, 'aboveAverage') ?? '1')
  const equal = yes(attr(rule, 'equalAverage'))
  const deviations = Number(attr(rule, 'stdDev') ?? 0)
  if (!Number.isInteger(deviations) || deviations < 0 || (equal && deviations !== 0)) return
  let sum = 0,
    count = 0
  for (const { raw } of selection) {
    if (typeof raw !== 'number') continue
    sum += raw
    count++
  }
  if (!count) return
  let cutoff = sum / count
  if (deviations) {
    // The range is the entire population. Center before squaring to
    // preserve small differences between numbers with a large offset.
    let squares = 0
    for (const { raw } of selection) if (typeof raw === 'number') squares += (raw - cutoff) ** 2
    cutoff += (above ? 1 : -1) * deviations * Math.sqrt(squares / count)
  }
  if (!Number.isFinite(cutoff)) return
  return ({ raw }) =>
    typeof raw === 'number' && (raw === cutoff ? equal : above ? raw > cutoff : raw < cutoff)
}

// Text rules use only their attributes, never companion formulas.
function predicate(rule: Element, type: string, selection: Value[]): Test | undefined {
  if (type === 'aboveAverage') return average(rule, selection)
  if (type === 'top10') {
    const rank = num(rule, 'rank')
    if (!Number.isInteger(rank) || rank < 1) return
    const sorted = numericValues(selection)
    if (!sorted.length) return
    const count = Math.min(
      sorted.length,
      yes(attr(rule, 'percent')) ? Math.max(1, Math.floor((sorted.length * rank) / 100)) : rank,
    )
    const bottom = yes(attr(rule, 'bottom'))
    const cutoff = sorted[bottom ? count - 1 : sorted.length - count]
    return ({ raw }) => typeof raw === 'number' && (bottom ? raw <= cutoff : raw >= cutoff)
  }
  if (type === 'duplicateValues' || type === 'uniqueValues') {
    const key = (raw: Scalar) => (typeof raw === 'string' ? raw.toUpperCase() : raw)
    const counts = new Map<Scalar, number>()
    for (const { raw } of selection) {
      const k = key(raw)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return ({ raw }) => (counts.get(key(raw)) === 1) === (type === 'uniqueValues')
  }
  const needle = attr(rule, 'text')?.toUpperCase()
  if (!needle) return
  return ({ raw }) => {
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

type Rule = { rule: Element; refs: string; extension?: Element }

// Modern bars can extend an ordinary rule by ID. Only rules with
// their own priority participate separately in the sheet-wide order.
export function sheetRules(root: Element) {
  const rules: Rule[] = []
  const bars = new Map<string, Element>()
  for (const ext of children(get(root, 'extLst'), 'ext')) {
    for (const group of children(get(ext, 'conditionalFormattings'), 'conditionalFormatting')) {
      const refs = get(group, 'sqref')?.textContent ?? ''
      for (const rule of children(group, 'cfRule')) {
        const type = attr(rule, 'type')
        if (type !== 'iconSet' && type !== 'dataBar') continue
        if (attr(rule, 'priority')) rules.push({ rule, refs })
        else {
          const id = attr(rule, 'id'),
            bar = get(rule, 'dataBar')
          if (bar && id) bars.set(id.toUpperCase(), bar)
        }
      }
    }
  }
  for (const group of children(root, 'conditionalFormatting')) {
    const refs = attr(group, 'sqref') ?? ''
    for (const rule of children(group, 'cfRule')) {
      let extension: Element | undefined
      if (bars.size && attr(rule, 'type') === 'dataBar') {
        for (const ext of children(get(rule, 'extLst'), 'ext')) {
          const id = get(ext, 'id')?.textContent?.trim().toUpperCase()
          if (!id || !bars.has(id)) continue
          extension = bars.get(id)
          bars.delete(id)
          break
        }
      }
      rules.push({ rule, refs, extension })
    }
  }
  return rules.sort((a, b) => num(a.rule, 'priority') - num(b.rule, 'priority'))
}

type Style = Partial<CSSStyleDeclaration>
type Patch = {
  style?: Style
  iconSet?: Visual
  dataBar?: Visual
  format?: { id: number; code?: string }
}

export function conditional(
  rules: Rule[],
  values: Value[],
  { dxfs, color, codes }: ReturnType<typeof styles>,
  rtl: boolean,
  date1904: boolean,
  rawNumbers: WeakMap<Cell, number>,
) {
  const patches = new Map<Value, Patch>()
  const stopped = new Set<Value>()
  let budget = 10_000_000,
    characters = 64_000_000
  if (!values.length) return
  // Only sheets using local reference operands need an address index.
  let index: Map<number, Scalar> | undefined
  function read(address: number) {
    if (!index) {
      index = new Map()
      for (const { row, col, raw } of values) index.set(key(row, col), raw)
    }
    const raw = index.get(address)
    if (typeof raw === 'string' && (characters -= raw.length) < 0) return
    return raw
  }
  for (const { refs, rule, extension } of rules) {
    const type = attr(rule, 'type')
    if (
      !type ||
      ![
        'cellIs',
        'aboveAverage',
        'colorScale',
        'dataBar',
        'iconSet',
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
    if (refs.length > 1_000_000 || (characters -= refs.length) < 0) break
    const ranges = refs
      .trim()
      .split(/\s+/)
      .map((s) => s.split(':', 2).map(position))
    // Work over stored cells only. A rule may address an entire million-row column.
    budget -= ranges.length * values.length
    if (budget < 0) break
    const selection = values.filter(({ row, col }) =>
      ranges.some(
        ([a, b = a]) => a && b && a.row <= row && row <= b.row && a.col <= col && col <= b.col,
      ),
    )
    if (!selection.length) continue
    const stop = yes(attr(rule, 'stopIfTrue'))
    const update = (value: Value, style?: Style) => {
      if (stopped.has(value)) return
      const patch = patches.get(value) ?? {}
      if (style) patch.style = { ...style, ...patch.style }
      patches.set(value, patch)
      if (stop) stopped.add(value)
      return patch
    }
    if (type === 'dataBar' || type === 'iconSet') {
      const data = numericValues(selection)
      const visual =
        type === 'dataBar'
          ? barRule(get(rule, type), extension, data, color, rtl)
          : iconRule(get(rule, type), data)
      if (!visual) continue
      for (const value of selection) {
        if (typeof value.raw !== 'number') continue
        const patch = update(value)
        if (patch) patch[type] ??= visual(value.raw)
      }
    } else if (type !== 'colorScale') {
      characters -= (attr(rule, 'text')?.length ?? 0) * selection.length
      for (const { raw } of selection) if (typeof raw === 'string') characters -= raw.length
      if (characters < 0) break
      const origin = ranges[0][0]
      const test =
        type === 'cellIs'
          ? origin && comparison(rule, origin, read)
          : predicate(rule, type, selection)
      if (!test) continue
      const dxf = dxfs[num(rule, 'dxfId', -1)]
      const pattern = get(dxf, 'fill', 'patternFill')
      const bg = color(get(pattern, 'bgColor')) ?? color(get(pattern, 'fgColor'))
      const ink = color(get(dxf, 'font', 'color'))
      const style: Style = {}
      if (bg) style.backgroundColor = bg
      if (ink) style.color = ink
      const bold = get(dxf, 'font', 'b'),
        italic = get(dxf, 'font', 'i')
      if (bold) style.fontWeight = yes(attr(bold, 'val') ?? '1') ? 'bold' : 'normal'
      if (italic) style.fontStyle = yes(attr(italic, 'val') ?? '1') ? 'italic' : 'normal'
      const fmt = get(dxf, 'numFmt')
      const id = num(fmt, 'numFmtId', -1)
      const code = attr(fmt, 'formatCode') ?? codes.get(id)
      const format =
        fmt && (code ? code.length <= 512 : Number.isInteger(id) && id >= 0 && id < 164)
          ? { id, code }
          : undefined
      for (const value of selection) {
        if (stopped.has(value) || !test(value)) continue
        const patch = update(value, style)
        if (patch) patch.format ??= format
      }
    } else {
      const scale = get(rule, 'colorScale')
      const colors = children(scale, 'color').map(color)
      const controls = children(scale, 'cfvo').map((n) => ({
        type: attr(n, 'type'),
        value: num(n, 'val'),
      }))
      const gradient = colorScale(numericValues(selection), controls, colors)
      if (!gradient) continue
      for (const value of selection) {
        if (typeof value.raw !== 'number') continue
        const backgroundColor = gradient(value.raw)
        if (backgroundColor) update(value, { backgroundColor })
      }
    }
  }
  // Resolve display formats once, after all predicates have read the
  // cached values. Uncached chart ranges must still see the original number.
  for (const [{ cell, raw }, { style, iconSet, dataBar, format }] of patches) {
    if (format && typeof raw === 'number') {
      rawNumbers.set(cell, raw)
      delete cell.general
      Object.assign(cell, formatCellNumber(String(raw), format.id, format.code, date1904))
    }
    cell.style = { ...cell.style, ...style }
    if (iconSet || dataBar) decorate(cell.style, iconSet, dataBar, rtl)
  }
}
