import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { formatNumber, formatCellNumber } from '../render/numbers.js'
import { accent, color, type Theme } from '../drawing/style.js'

export const val = (n: NodeRef, tag: string) => attr(get(n, tag), 'val')
export const flag = (n: NodeRef, tag: string, fallback = false) =>
  get(n, tag) ? yes(val(n, tag) ?? '1') : fallback

export function title(node: NodeRef, fields?: ReadonlyMap<string, string>) {
  const tx = get(node, 'tx')
  const rich = children(get(tx, 'rich'), 'p')
    .map((p) =>
      children(p)
        .map((r) => {
          // Field placeholders are localized. Use the type, preserving
          // authored text around the fields and unknown field results.
          if (fields && r.localName === 'br') return '\n'
          if (fields && r.localName === 'fld') {
            const value = fields.get((attr(r, 'type') ?? '').toUpperCase())
            if (value !== undefined) return value
          }
          return get(r, 't')?.textContent ?? ''
        })
        .join(''),
    )
    .join(fields ? '\n' : ' ')
  return (
    rich || get(tx, 'v')?.textContent || get(tx, 'strRef', 'strCache', 'pt', 'v')?.textContent || ''
  )
}

// Quoted or escaped percent signs are literal text, not scaling instructions.
export function percentFormat(code?: string) {
  return !!code?.replace(/"[^"]*"|\\./g, '').includes('%')
}

export function formatted(value: number, format?: string, epoch = false) {
  const raw = String(Number(value.toPrecision(12)))
  return !format || /^general$/i.test(format) ? raw : formatNumber(raw, 0, format, epoch)
}

// ECMA-376 §21.2.2: idx is a position, not a sequence number. Keep holes
// in the cache even when ptCount exceeds the number of serialized points.
export type RangeLookup = (formula: string, labelCount?: number) => string[]
function cache(source: NodeRef, lookup?: RangeLookup) {
  const ref = children(source)[0]
  const node = ref?.localName.endsWith('Ref')
    ? children(ref).find((n) => n.localName.endsWith('Cache'))
    : ref
  const format = get(node, 'formatCode')?.textContent ?? undefined
  const points = new Map<number, string>()
  let count = Math.min(100000, Math.max(0, Math.floor(num(get(node, 'ptCount'), 'val'))))
  const levels = children(node, 'lvl')
  for (const level of levels.length ? levels.reverse() : [node]) {
    for (const pt of children(level, 'pt')) {
      const index = num(pt, 'idx', -1)
      const text = get(pt, 'v')?.textContent
      if (!Number.isInteger(index) || index < 0 || index >= 100000 || !text?.trim()) continue
      points.set(
        index,
        levels.length && points.has(index) ? points.get(index) + ' / ' + text : text,
      )
      count = Math.max(count, index + 1)
    }
  }
  const formula = get(ref, 'f')?.textContent
  if (!points.size && lookup && formula) {
    const values = lookup(formula)
    count = Math.max(count, values.length)
    values.forEach((value, i) => {
      if (value.trim()) points.set(i, value)
    })
  }
  return { points, count, format, unresolved: !!formula && !node && !points.size }
}

// [MS-ODRAWXML] data label extensions may occur alongside other
// extensions. Match their element names independently of the prefix.
export function labelExtension(node: NodeRef, name: string) {
  for (const ext of children(get(node, 'extLst'), 'ext')) {
    const field = get(ext, name)
    if (field?.namespaceURI === 'http://schemas.microsoft.com/office/drawing/2012/chart')
      return field
  }
}

// The series range is independent of label order, point visibility and
// the category cache. Its values are already formatted display strings.
function labelRange(ser: Element, count: number, lookup?: RangeLookup) {
  const range = labelExtension(ser, 'datalabelsRange')
  if (!range || !count) return
  const cells = new Map<number, string>()
  const stored = get(range, 'dlblRangeCache')
  for (const point of children(stored, 'pt')) {
    const index = num(point, 'idx', -1)
    if (Number.isInteger(index) && index >= 0 && index < count)
      cells.set(index, get(point, 'v')?.textContent ?? '')
  }
  const formula = get(range, 'f')?.textContent
  if (!cells.size && formula && lookup)
    lookup(formula, count).forEach((value, i) => {
      if (i < count) cells.set(i, value)
    })
  return cells
}

export function chartColor(node: NodeRef, theme: Theme, fallback: string, line = false) {
  const pr = get(node, 'spPr')
  const shape = line ? get(pr, 'ln') : pr
  if (get(shape, 'noFill')) return 'transparent'
  return color(get(shape, 'solidFill') ?? get(shape, 'gradFill', 'gsLst', 'gs'), theme, fallback)
}

export interface Point {
  index: number
  x: number
  raw: number
  size: number
  low: number
  high: number
  node?: Element
}
export interface Series {
  node: Element
  name: string
  caption?: string
  ordinal: number
  color: string
  line: string
  points: (Point | undefined)[]
  format?: string
  labels: Map<number, Element>
  labelRange?: Map<number, string>
}
export interface Group {
  node: Element
  type: string
  axis: NodeRef
  category: NodeRef
  numeric: boolean
  horizontal: boolean
  stacked: boolean
  percent: boolean
  series: Series[]
}

function numeric(text?: string) {
  const v = Number(text)
  return Number.isFinite(v) && Math.abs(v) < 1e100 ? v : undefined
}

export function readChart(chart: Element, theme: Theme, epoch: boolean, lookup?: RangeLookup) {
  const plot = get(chart, 'plotArea')
  const axes = new Map(
    children(plot)
      .filter((n) => n.localName.endsWith('Ax'))
      .map((n) => [val(n, 'axId'), n]),
  )
  if (axes.size > 32) throw Error('Too many chart axes')
  const blanks = val(chart, 'dispBlanksAs') ?? 'gap'
  const visibleOnly = flag(chart, 'plotVisOnly', true)
  const groups: Group[] = []
  const categories: string[] = []
  let dateCategories = false
  let serial = 0,
    count = 0,
    budget = 400000
  for (const node of children(plot)) {
    const type = node.localName.replace(/(?:3D)?Chart$/, '')
    if (
      ![
        'bar',
        'line',
        'area',
        'pie',
        'ofPie',
        'doughnut',
        'radar',
        'scatter',
        'bubble',
        'stock',
        'surface',
      ].includes(type)
    )
      continue
    const ids = children(node, 'axId').map((n) => axes.get(attr(n, 'val')))
    const numericX = type === 'scatter' || type === 'bubble'
    const category = numericX
      ? ids[0]
      : ids.find((n) => n?.localName === 'catAx' || n?.localName === 'dateAx')
    const axis = ids.find((n) => n?.localName === 'valAx' && n !== category)
    const grouping = val(node, 'grouping')
    const percent = grouping === 'percentStacked'
    const stacked = percent || grouping === 'stacked'
    const series: Series[] = []
    const nodes = children(node, 'ser').sort(
      (a, b) => num(get(a, 'order'), 'val') - num(get(b, 'order'), 'val'),
    )
    const totals: number[] = []
    const sharedLabels = new Map(
      children(get(node, 'dLbls'), 'dLbl').map((n) => [num(get(n, 'idx'), 'val'), n]),
    )
    const sparseLimit = 100000
    for (const ser of nodes) {
      const values = cache(get(ser, numericX ? 'yVal' : 'val'), lookup)
      const source = get(ser, numericX ? 'xVal' : 'cat')
      const stringX = type === 'scatter' && !!(get(source, 'strRef') || get(source, 'strLit'))
      const cats = cache(source, lookup)
      const dateFormat =
        category?.localName === 'dateAx' && (get(source, 'numRef') || get(source, 'numLit'))
          ? attr(get(category, 'numFmt'), 'formatCode')
          : undefined
      const categoryFormat = cats.format ?? dateFormat
      const sizes = cache(get(ser, 'bubbleSize'), lookup)
      const length = Math.min(sparseLimit, Math.max(values.count, cats.count))
      if ((budget -= length) < 0 || serial >= 512) throw Error('Chart too large')
      const ordinal = serial++
      // A formula alone cannot establish visible values. Keep sparse
      // caches, literal series and resolved workbook references intact.
      if (visibleOnly && values.unresolved) continue
      if (!numericX) count = Math.max(count, length)
      const overrides = new Map(children(ser, 'dPt').map((n) => [num(get(n, 'idx'), 'val'), n]))
      const points = Array.from({ length }, (_, index): Point | undefined => {
        const cat = cats.points.get(index)
        if (!numericX && cat != null && categories[index] == null) {
          const n = numeric(cat)
          if (categoryFormat && n != null && !/^general$/i.test(categoryFormat)) {
            const display = formatCellNumber(
              String(Number(n.toPrecision(12))),
              0,
              categoryFormat,
              epoch,
            )
            categories[index] = display.text
            if (display.numberKind === 'date') dateCategories = true
          } else categories[index] = cat
        }
        // Text categories on a scatter axis use one-based ordinal X
        // positions. Holes still occupy their original cache indices.
        const x =
          numericX && (cats.count || stringX)
            ? (numeric(cat) ?? (stringX && cat?.trim() ? index + 1 : undefined))
            : index + 1
        const raw =
          numeric(values.points.get(index)) ??
          (blanks === 'zero' && !values.points.has(index) ? 0 : undefined)
        const size = numeric(sizes.points.get(index))
        if (raw == null || x == null || (type === 'bubble' && size == null)) return
        totals[index] = (totals[index] ?? 0) + Math.abs(raw)
        return { index, x, raw, low: 0, high: raw, size: size ?? 1, node: overrides.get(index) }
      })
      // Series indices span chart groups, independently of plot and legend order.
      const index = num(get(ser, 'idx'), 'val', ordinal)
      const palette = Number.isSafeInteger(index) && index >= 0 ? index : ordinal
      const fill = chartColor(ser, theme, accent(theme, palette))
      const line = chartColor(ser, theme, fill, true)
      const caption = title(ser) || cache(get(ser, 'tx'), lookup).points.get(0)
      series.push({
        node: ser,
        ordinal,
        caption,
        name: caption || 'Series ' + (ordinal + 1),
        color: fill,
        line,
        points,
        format: values.format,
        labelRange: labelRange(ser, length, lookup),
        labels: get(ser, 'dLbls')
          ? new Map(children(get(ser, 'dLbls'), 'dLbl').map((n) => [num(get(n, 'idx'), 'val'), n]))
          : sharedLabels,
      })
    }
    if (stacked) {
      const positive: number[] = [],
        negative: number[] = []
      for (const s of series)
        for (const point of s.points) {
          if (!point) continue
          const value = percent ? point.raw / (totals[point.index] || 1) : point.raw
          const stack = value < 0 ? negative : positive
          point.low = stack[point.index] ?? 0
          point.high = point.low + value
          stack[point.index] = point.high
        }
    }
    if (series.length)
      groups.push({
        node,
        type,
        axis,
        category,
        numeric: numericX,
        horizontal: val(node, 'barDir') === 'bar',
        stacked,
        percent,
        series,
      })
  }
  return { groups, categories, count, blanks, dateCategories }
}

export const maxAutoIntervals = 10

interface ScaleOptions {
  format?: string
  zero?: boolean
  percent?: boolean
  intervals?: number
  padding?: number
  nearest?: boolean
  integerTicks?: boolean
  capacity?: number
  slide?: { padding?: number; category?: boolean; fit: (digits: number) => number }
}

// Pick the nearest 1/2/5 unit by geometric distance, or the next
// larger unit for a strict interval target. Count the actual intervals
// after the same outward rounding used to set the endpoints.
function automaticUnit(
  min: number,
  max: number,
  span: number,
  { intervals = 5, nearest, integerTicks, capacity, slide }: ScaleOptions,
) {
  const whole = integerTicks && span >= 2
  if (slide) {
    // The nominal label box allows at least six digits per interval.
    const digits = 1 + Math.floor(Math.log10(Math.max(1, Math.abs(max))))
    intervals = slide.fit(Math.max(6, digits))
  }
  const target = Math.max(slide ? 1 : 2, Math.min(maxAutoIntervals, intervals))
  const rough = Math.max(whole ? 1 : 0, (max - min) / target) || 1
  const power = 10 ** Math.floor(Math.log10(rough)) || 1
  const limit = Math.min(capacity ?? Infinity, Math.max(4, intervals * 1.5))
  for (const [factor, next] of [
    [1, 2],
    [2, 5],
    [5, 10],
  ]) {
    const unit = factor * power
    if (!nearest) {
      if (unit >= rough * (1 - 1e-10)) return unit
      continue
    }
    const count = Math.ceil(max / unit - 1e-10) - Math.floor(min / unit + 1e-10)
    if (count <= limit && rough <= power * Math.sqrt(factor * next)) return unit
  }
  return 10 * power
}

export function scale(axis: NodeRef, values: number[], options: ScaleOptions = {}) {
  const {
    zero,
    percent,
    padding = 0.14,
    nearest,
    format = attr(get(axis, 'numFmt'), 'formatCode') ?? (percent ? '0%' : undefined),
  } = options
  const scaling = get(axis, 'scaling')
  const base = numeric(val(scaling, 'logBase'))
  if (base && base >= 2 && base <= 1000) {
    const log = (v: number) => Math.log(v) / Math.log(base)
    let low = Infinity,
      high = -Infinity
    for (const v of values)
      if (v > 0) {
        low = Math.min(low, v)
        high = Math.max(high, v)
      }
    const a = numeric(val(scaling, 'min')),
      b = numeric(val(scaling, 'max'))
    const min = a && a > 0 ? log(a) : Number.isFinite(low) ? Math.floor(log(low)) : 0
    const max = Math.max(
      min + 0.0001,
      b && b > 0 ? log(b) : high > 0 ? Math.ceil(log(high)) : min + 1,
    )
    const ticks = []
    const step = Math.max(1, Math.ceil((max - min) / 12))
    for (let i = Math.ceil(min); i <= max + 0.00001; i += step) ticks.push(base ** i)
    return {
      ticks,
      format,
      ratio: (v: number) => {
        const ratio = v <= 0 ? -1 : (log(v) - min) / (max - min)
        return val(scaling, 'orientation') === 'maxMin' ? 1 - ratio : ratio
      },
    }
  }
  let min = Infinity,
    max = -Infinity
  for (const v of values) {
    min = Math.min(min, v)
    max = Math.max(max, v)
  }
  if (!Number.isFinite(min)) min = 0
  if (!Number.isFinite(max)) max = 1
  // Keep a zero baseline for magnitude plots and for data whose spread is
  // large relative to its distance from zero. Reserve headroom before rounding
  // outwards. Percent stacks already have meaningful bounds at +/-100%.
  const span = max - min
  if (options.slide) {
    // Include zero for constant data or when the spread exceeds one sixth
    // of the largest magnitude. Bubbles use the padded span on both ends.
    const baseline = percent || !span || 6 * span > Math.max(Math.abs(min), Math.abs(max))
    const lo = baseline ? Math.min(min, 0) : min
    const hi = baseline ? Math.max(max, 0) : max
    const room = percent ? 0 : (hi - lo) * (options.padding ?? 0.05)
    const margin = (hi - lo || 1) * 1.1 * (options.slide.padding ?? 0)
    // A narrow category range that omits zero extends half its data span
    // towards zero. Radar axes omit padding at the far end.
    const near = options.slide.category && !baseline ? span / 2 : room
    min = margin ? Math.min(lo, min - margin) : lo ? lo - (lo > 0 ? near : room) : 0
    max = margin ? Math.max(hi, max + margin) : hi ? hi + (hi < 0 ? near : room) : 0
    if (!lo && !hi) max = 1
  } else if (!percent) {
    const room = (span || (zero && nearest ? Math.abs(max) : 0)) * padding
    // Headroom must not introduce a negative tick into all-positive data
    // or vice versa. Bubble plots still need room around the zero point.
    if (min !== 0 || padding > 0.2) min = nearest && min > 0 ? Math.max(0, min - room) : min - room
    if (max !== 0 || padding > 0.2) max = nearest && max < 0 ? Math.min(0, max + room) : max + room
  }
  if (!options.slide && (zero || percent || span >= Math.max(Math.abs(min), Math.abs(max)) * 0.3)) {
    min = Math.min(0, min)
    max = Math.max(0, max)
  }
  if (min === max) {
    const delta = Math.abs(min) * 0.1 || 1
    max += delta
    if (min) min -= delta
  }
  // Extended chart axes carry these settings as attributes.
  const optionsNode = get(axis, 'valScaling')
  const a = numeric(val(scaling, 'min') ?? attr(optionsNode, 'min')),
    b = numeric(val(scaling, 'max') ?? attr(optionsNode, 'max'))
  if (a != null) min = a
  if (b != null) max = b
  if (max <= min) {
    if (b != null) min = max - (Math.abs(max) * 0.1 || 1)
    else max = min + (Math.abs(min) * 0.1 || 1)
  }
  const unit = numeric(val(axis, 'majorUnit') ?? attr(optionsNode, 'majorUnit'))
  const step = unit && unit > 0 ? unit : automaticUnit(min, max, span, options)
  if (a == null) min = Math.floor(min / step + 1e-10) * step
  if (b == null) max = Math.ceil(max / step - 1e-10) * step
  const reverse = val(scaling, 'orientation') === 'maxMin'
  const ticks: number[] = []
  const stride = step * Math.max(1, Math.ceil((max - min) / step / 20 - 1e-10))
  for (let i = 0; i <= 20 && min + i * stride <= max + stride * 1e-7; i++)
    ticks.push(Math.abs(min + i * stride) < stride * 1e-9 ? 0 : min + i * stride)
  return {
    ticks,
    format,
    ratio: (v: number) => (reverse ? (max - v) / (max - min || 1) : (v - min) / (max - min || 1)),
  }
}
