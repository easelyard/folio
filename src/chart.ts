import { paths } from './geometry'
import { text } from './text'
import { attr, children, get, num, px, rel, type NodeRef, type Parts } from './package'
import { record, type PaintContext } from './pages'
import { color, fillNode, paint, stroke, type Theme } from './style'
import {
  accent,
  chartColor,
  flag,
  formatted,
  readChart,
  scale,
  title,
  val,
  type RangeLookup,
  type Group,
  type Series,
  type Point,
} from './chartData'

const tau = Math.PI * 2
const circular = (g: Group) => ['pie', 'ofPie', 'doughnut'].includes(g.type)
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const lineType = (g: Group) => ['line', 'scatter', 'radar'].includes(g.type)

export function chartPart(pkg: Parts, ref: Element) {
  const path = pkg.paths.get(ref.ownerDocument)
  if (path) return pkg.xml(pkg.link(path, undefined, rel(ref)))
}

export function drawChart(
  page: PaintContext,
  pkg: Parts,
  space: Element,
  theme: Theme,
  w: number,
  h: number,
  lookup?: RangeLookup,
  defaultSize = 13,
) {
  const chart = get(space, 'chart')
  if (!chart || w < 1 || h < 1) return
  const epoch = flag(space, 'date1904')
  const { groups, categories, count, blanks } = readChart(chart, theme, epoch, lookup)
  const c = page.canvas
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  c.textBaseline = 'middle'
  c.textAlign = 'left'
  c.direction = 'ltr'
  c.letterSpacing = '0px'
  const textSize = (node: NodeRef, fallback: number) => {
    const rp = get(node, 'txPr', 'p', 'pPr', 'defRPr') ?? get(node, 'txPr', 'p', 'endParaRPr')
    return Math.max(5, Math.min(120, num(rp, 'sz', fallback * 75) / 75))
  }
  const size = textSize(space, Math.max(6, Math.min(defaultSize, w / 19, h / 12)))
  const ink = color(get(space, 'txPr', 'p', 'pPr', 'defRPr', 'solidFill'), theme, '#454545')
  const font = (n: number, bold = false, style?: NodeRef) => {
    const face = attr(get(style, 'latin'), 'typeface')
    const family = face && /^[\p{L}\p{N} ._-]+$/u.test(face) ? '"' + face + '", ' : ''
    return (
      (attr(style, 'i') === '1' ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      n +
      'px ' +
      family +
      'Calibri, Carlito, Arial, "Microsoft YaHei", sans-serif'
    )
  }
  const baseFont = font(size)
  c.font = baseFont
  const background = fillNode(get(space, 'spPr'))
  if (!background || background.localName !== 'noFill') {
    c.fillStyle = paint(c, theme, background, w, h) ?? '#fff'
    c.fillRect(0, 0, w, h)
  }
  let textBudget = 8000
  function label(
    text: string,
    x: number,
    y: number,
    limit: number,
    align: 'center' | 'left' | 'right' = 'center',
    n = size,
    fill = ink,
    bold = false,
    style?: NodeRef,
  ) {
    if (!text || limit <= 0 || --textBudget < 0 || !Number.isFinite(x + y)) return
    c.font = font(n, bold, style)
    const width = Math.min(limit, c.measureText(text).width)
    const origin = x - (align === 'center' ? width / 2 : align === 'right' ? width : 0)
    const left = x === 0 && y === 0 ? origin : Math.max(0, Math.min(w - width, origin))
    c.fillStyle = fill
    c.fillText(text, left, y, width)
    record(page, text, left, y - n / 2, width, n)
    c.font = baseFont
  }
  function line(x: number, y: number, x2: number, y2: number, stroke: string, width = 1) {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.stroke()
  }
  let l = size,
    r = w - size,
    t = size * 0.4,
    b = h - size * 0.25
  const heading = get(chart, 'title')
  const caption =
    title(heading) ||
    (heading && lookup ? lookup(get(heading, 'tx', 'strRef', 'f')?.textContent ?? '')[0] : '')
  if (caption) {
    const rich = get(heading, 'tx', 'rich', 'p')
    const rp = get(rich, 'r', 'rPr') ?? get(rich, 'pPr', 'defRPr')
    const n = Math.min(
      h / 4,
      num(rp, 'sz', textSize(heading, Math.max(size, Math.min(20, size * 1.4))) * 75) / 75,
    )
    label(
      caption,
      w / 2,
      t + n / 2,
      w - size * 2,
      'center',
      n,
      color(get(rp, 'solidFill'), theme, ink),
      attr(rp, 'b') !== '0',
      rp,
    )
    if (!flag(heading, 'overlay')) t += n + size * 0.85
  }
  const invertNegative = (g: Group, s: Series, p: Point) =>
    p.raw < 0 &&
    flag(p.node, 'invertIfNegative', flag(s.node, 'invertIfNegative', g.type === 'bar' && !g.stacked))
  const pointColor = (g: Group, s: Series, i: number) => {
    const point = s.points[i]
    const base = flag(g.node, 'varyColors', circular(g)) ? accent(theme, i) : s.color
    const inverted = point && invertNegative(g, s, point)
    const invert = inverted ? s.node.getElementsByTagNameNS('*', 'invertSolidFillFmt')[0] : undefined
    return chartColor(point?.node, theme, inverted ? chartColor(invert, theme, '#ffffff') : base)
  }
  const category = (index: number) => categories[index] ?? String(index + 1)
  function defaultMarker(g: Group, index: number) {
    const auto = ['diamond', 'square', 'triangle', 'circle', 'x', 'plus'][index % 6]
    if (g.type === 'scatter')
      return /marker/i.test(val(g.node, 'scatterStyle') ?? 'lineMarker') ? auto : 'none'
    if (g.type === 'radar') return val(g.node, 'radarStyle') === 'marker' ? auto : 'none'
    return flag(g.node, 'marker') ? auto : 'none'
  }
  const legend = get(chart, 'legend')
  if (legend && groups.length) {
    const deleted = new Set(
      children(legend, 'legendEntry')
        .filter((n) => flag(n, 'delete'))
        .map((n) => num(get(n, 'idx'), 'val')),
    )
    const pos = val(legend, 'legendPos') ?? 'r'
    const vertical = !['t', 'b'].includes(pos)
    const entries = groups
      .flatMap((g) =>
        circular(g)
          ? g.series[0].points.slice(0, 512).map((_, i) => ({
              name: category(i),
              fill: pointColor(g, g.series[0], i),
              g,
              s: g.series[0],
              i,
            }))
          : g.series.map((s, i) => ({ name: s.name, fill: s.color, g, s, i })),
      )
      .filter((_, i) => !deleted.has(i))
    const rp = get(legend, 'txPr', 'p', 'pPr', 'defRPr') ?? get(legend, 'txPr', 'p', 'endParaRPr')
    const bold = ['1', 'true'].includes(attr(rp, 'b') ?? '')
    const foreground = color(get(rp, 'solidFill'), theme, ink)
    const requested = textSize(legend, textSize(space, Math.min(size, 40 / 3)))
    // Pack by measured label width, then wrap. Never truncate a final
    // incomplete row to make the legend fit an estimated column count.
    function pack(n: number) {
      c.font = font(n, bold, rp)
      const gap = n * 0.9,
        pitch = n * 1.25
      const extent = Math.max(n * 2, r - l)
      const lines: {
        span: number
        items: { entry: (typeof entries)[number]; key: number; width: number }[]
      }[] = []
      for (const entry of entries) {
        const key = n * (lineType(entry.g) ? 2.15 : 1.1)
        const width = Math.min(c.measureText(entry.name).width + key, extent * (vertical ? 0.38 : 1))
        let current = lines.at(-1)
        if (!current || vertical || current.span + gap + width > extent) {
          current = { span: 0, items: [] }
          lines.push(current)
        }
        current.span += (current.items.length ? gap : 0) + width
        current.items.push({ entry, key, width })
      }
      c.font = baseFont
      return {
        lines,
        pitch,
        height: lines.length * pitch,
        span: lines.reduce((m, v) => Math.max(m, v.span), 0),
      }
    }
    let n = requested,
      layout = pack(n)
    const available = (b - t) * (vertical ? 1 : 0.33)
    if (layout.height > available) {
      n *= Math.max(0.75, available / layout.height)
      layout = pack(n)
    }
    const startY = vertical ? (b + t - layout.height) / 2 : pos === 't' ? t : b - layout.height
    for (const [row, items] of layout.lines.entries()) {
      const y = startY + (row + 0.5) * layout.pitch
      let x = vertical ? (pos === 'l' ? l : r - layout.span) : (w - items.span) / 2
      for (const { entry, key, width } of items.items) {
        const { s, g, i } = entry
        if (lineType(g)) {
          if (g.type !== 'scatter' || val(g.node, 'scatterStyle') !== 'marker')
            line(
              x,
              y,
              x + key * 0.85,
              y,
              s.line,
              Math.max(1.5, px(num(get(s.node, 'spPr', 'ln'), 'w', 24000))),
            )
          marker(s, undefined, x + key * 0.425, y, defaultMarker(g, i), n * 0.4)
        } else {
          c.fillStyle = entry.fill
          c.fillRect(x, y - n * 0.35, n * 0.7, n * 0.7)
        }
        label(entry.name, x + key, y, width - key, 'left', n, foreground, bold, rp)
        x += width + n * 0.9
      }
    }
    if (!flag(legend, 'overlay')) {
      if (vertical) {
        if (pos === 'l') l += layout.span + n * 0.5
        else r -= layout.span + n * 0.5
      } else if (pos === 't') t += layout.height + n * 0.6
      else b -= layout.height + n * 0.6
    }
  }

  const cartesian = groups.filter((g) => !circular(g) && g.type !== 'radar')
  const horizontal = cartesian[0]?.horizontal
  const axes = new Map<NodeRef, ReturnType<typeof scale>>()
  for (const group of cartesian) {
    if (axes.has(group.axis)) continue
    const related = cartesian.filter((g) => g.axis === group.axis)
    const values: number[] = []
    for (const g of related) for (const s of g.series) for (const p of s.points) if (p) values.push(p.high)
    const axisSize = textSize(group.axis, size)
    const length = horizontal ? r - l : b - t - size * 1.5
    // XY axes need extra space around their ticks and point symbols.
    const intervals = Math.max(
      related.some((g) => g.numeric) ? 2.5 : 3.5,
      Math.floor(length / (axisSize * (horizontal ? 4.5 : group.numeric ? 3.5 : 2.7))),
    )
    axes.set(
      group.axis,
      scale(group.axis, values, {
        zero: related.some((g) => ['bar', 'area'].includes(g.type) || g.stacked),
        percent: group.percent,
        intervals,
        padding: related.some((g) => g.type === 'bubble') ? 0.22 : 0.14,
      }),
    )
  }
  const first = cartesian[0]
  const cat = first?.category
  const catTitle = title(get(cat, 'title'))
  const catSize = textSize(cat, size)
  const showCat = !flag(cat, 'delete') && val(cat, 'tickLblPos') !== 'none'
  const sideWidth = new Map<NodeRef, number>()
  if (first) {
    if (horizontal) {
      c.font = font(catSize)
      const widest = categories.slice(0, 1000).reduce((m, v) => Math.max(m, c.measureText(v).width), size * 2)
      c.font = baseFont
      if (showCat) l += Math.min(w * 0.33, widest + size * 0.7)
      if (catTitle) l += size * 1.6
    } else {
      if (showCat) b -= catSize * 1.5
      if (catTitle) b -= size * 1.6
    }
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      c.font = font(textSize(axis, size))
      const extra = title(get(axis, 'title')) ? size * 1.6 : 0
      const span = Math.min(
        w * 0.22,
        Math.max(size, ...domain.ticks.map((n) => c.measureText(formatted(n, domain.format, epoch)).width)) +
          size * 0.7,
      )
      c.font = baseFont
      sideWidth.set(axis, span)
      if (horizontal) {
        if (val(axis, 'axPos') === 't') t += size * 1.5 + extra
        else b -= size * 1.5 + extra
      } else if (val(axis, 'axPos') === 'r') r -= span + extra
      else l += span + extra
    }
  }
  const manual = get(chart, 'plotArea', 'layout', 'manualLayout')
  if (manual && val(manual, 'layoutTarget') === 'inner') {
    const x = num(get(manual, 'x'), 'val', l / w),
      y = num(get(manual, 'y'), 'val', t / h)
    const width = num(get(manual, 'w'), 'val', (r - l) / w),
      height = num(get(manual, 'h'), 'val', (b - t) / h)
    if (width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= 1.01 && y + height <= 1.01) {
      l = x * w
      t = y * h
      r = l + width * w
      b = t + height * h
    }
  }
  if (r - l < 8 || b - t < 8) {
    c.restore()
    return
  }
  const width = r - l,
    height = b - t
  const plotFill = fillNode(get(chart, 'plotArea', 'spPr'))
  const brush = paint(c, theme, plotFill, width, height)
  if (brush) {
    c.fillStyle = brush
    c.fillRect(l, t, width, height)
  }
  const xDomain = new Map<NodeRef, ReturnType<typeof scale>>()
  for (const g of cartesian)
    if (g.numeric && !xDomain.has(g.category)) {
      const x: number[] = []
      for (const other of cartesian)
        if (other.numeric && other.category === g.category)
          for (const s of other.series) for (const p of s.points) if (p) x.push(p.x)
      xDomain.set(
        g.category,
        scale(g.category, x, {
          intervals: Math.floor(width / (textSize(g.category, size) * 4.5)),
          padding: cartesian.some((o) => o.category === g.category && o.type === 'bubble') ? 0.22 : 0.14,
        }),
      )
    }
  const between =
    cartesian.some((g) => g.type === 'bar' || g.type === 'stock') ||
    val(first?.axis, 'crossBetween') === 'between'
  function categoryRatio(index: number, axis: NodeRef) {
    const ratio = between || count <= 1 ? (index + 0.5) / Math.max(1, count) : index / (count - 1)
    return val(get(axis, 'scaling'), 'orientation') === 'maxMin' ? 1 - ratio : ratio
  }
  function verticalTitle(text: string, x: number) {
    c.save()
    c.translate(x, (t + b) / 2)
    c.rotate(-Math.PI / 2)
    label(text, 0, 0, height)
    c.restore()
  }
  const axisLabels: (() => void)[] = []
  const gridInk = defaultSize > 13 ? '#888888' : '#b0b0b0'
  const axisInk = '#777777'
  function crossing(axis: NodeRef, domain: ReturnType<typeof scale>) {
    const mode = val(axis, 'crosses')
    const reverse = val(get(axis, 'scaling'), 'orientation') === 'maxMin'
    if (mode === 'max') return reverse ? 0 : 1
    if (mode === 'min') return reverse ? 1 : 0
    return clamp(domain.ratio(num(get(axis, 'crossesAt'), 'val')))
  }
  function tick(axis: NodeRef, x: number, y: number, alongX: boolean, sign: number) {
    const kind = val(axis, 'majorTickMark') ?? 'out'
    if (kind === 'none') return
    const d = size * 0.22 * sign
    const a = kind === 'in' || kind === 'cross' ? -d : 0
    const z = kind === 'out' || kind === 'cross' ? d : 0
    if (alongX) line(x, y + a, x, y + z, axisInk)
    else line(x + a, y, x + z, y, axisInk)
  }
  if (first) {
    const base = crossing(first.axis, axes.get(first.axis)!)
    const numericX = xDomain.get(cat)
    const cross = numericX ? crossing(cat, numericX) : val(cat, 'crosses') === 'max' ? 1 : 0
    const catX = l + base * width,
      catY = b - base * height
    const valueX = l + cross * width,
      valueY = b - cross * height
    // Keep unpositioned category labels out of negative bars. A declared
    // nextTo position still follows the crossing axis, including crossesAt.
    const outside =
      first.type === 'bar' &&
      base > 0 &&
      base < 1 &&
      !get(first.axis, 'crossesAt') &&
      !get(first.axis, 'crosses') &&
      !get(cat, 'crossesAt') &&
      !get(cat, 'crosses')
    const catPos = val(cat, 'tickLblPos') ?? (outside ? 'low' : 'nextTo')
    const categoryX = catPos === 'low' ? l : catPos === 'high' ? r : catX
    const categoryY = catPos === 'low' ? b : catPos === 'high' ? t : catY
    const catSign = catPos === 'high' || (catPos === 'nextTo' && base === 1) ? -1 : 1
    const labelY = categoryY + catSign * catSize * 0.85
    const labelX = categoryX - catSign * catSize * 0.45
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      const opposite = val(axis, 'axPos') === (horizontal ? 't' : 'r')
      const grid = get(axis, 'majorGridlines')
      const style = chartColor(grid, theme, gridInk, true)
      const gridWidth = Math.max(0.5, px(num(get(grid, 'spPr', 'ln'), 'w', 12700)))
      const axisSize = textSize(axis, size)
      const text = title(get(axis, 'title'))
      const span = sideWidth.get(axis) ?? 0
      const axisX = opposite ? r : valueX,
        axisY = opposite ? t : valueY
      const pos = val(axis, 'tickLblPos') ?? 'nextTo'
      const high = pos === 'high' || (pos === 'nextTo' && opposite)
      const xLabel = (pos === 'nextTo' ? axisX : high ? r : l) + (high ? 1 : -1) * axisSize * 0.42
      const yLabel = (pos === 'nextTo' ? axisY : high ? t : b) + (high ? -1 : 1) * axisSize * 0.85
      for (const mark of domain.ticks) {
        const ratio = domain.ratio(mark),
          x = l + width * ratio,
          y = b - height * ratio
        if (grid || (!axis && axis === first.axis)) {
          if (horizontal) line(x, t, x, b, style, gridWidth)
          else line(l, y, r, y, style, gridWidth)
        }
        if (horizontal) tick(axis, x, axisY, true, opposite ? -1 : 1)
        else tick(axis, axisX, y, false, opposite ? 1 : -1)
        if (pos === 'none') continue
        const value = formatted(mark, domain.format, epoch)
        axisLabels.push(() => {
          if (horizontal) label(value, x, yLabel, width / domain.ticks.length, 'center', axisSize)
          else label(value, xLabel, y, span - size * 0.4, high ? 'left' : 'right', axisSize)
        })
      }
      const edge = chartColor(axis, theme, axisInk, true)
      if (horizontal) line(l, axisY, r, axisY, edge)
      else line(axisX, t, axisX, b, edge)
      if (text) {
        if (horizontal) label(text, (l + r) / 2, opposite ? t - 2.3 * size : b + 2.3 * size, width)
        else verticalTitle(text, opposite ? r + span + size * 0.6 : l - span - size * 0.6)
      }
    }
    if (!flag(cat, 'delete')) {
      if (numericX) {
        const grid = get(cat, 'majorGridlines')
        for (const mark of numericX.ticks) {
          const x = l + numericX.ratio(mark) * width
          if (grid)
            line(
              x,
              t,
              x,
              b,
              chartColor(grid, theme, gridInk, true),
              Math.max(0.5, px(num(get(grid, 'spPr', 'ln'), 'w', 12700))),
            )
          tick(cat, x, catY, true, catSign)
          if (showCat)
            axisLabels.push(() =>
              label(
                formatted(mark, numericX.format, epoch),
                x,
                labelY,
                width / numericX.ticks.length,
                'center',
                catSize,
              ),
            )
        }
      } else {
        const skip = Math.max(
          1,
          Math.floor(num(get(cat, 'tickLblSkip'), 'val')),
          Math.ceil((count * catSize * (horizontal ? 1.4 : 2)) / (horizontal ? height : width)),
        )
        for (let i = 0; i < count; i += skip) {
          const k = categoryRatio(i, cat),
            x = l + k * width,
            y = b - k * height
          if (horizontal) tick(cat, catX, y, false, -catSign)
          else tick(cat, x, catY, true, catSign)
          if (!showCat) continue
          axisLabels.push(() => {
            if (horizontal) label(category(i), labelX, y, l - size, catSign === 1 ? 'right' : 'left', catSize)
            else label(category(i), x, labelY, ((skip * width) / count) * 0.97, 'center', catSize)
          })
        }
      }
      const edge = chartColor(cat, theme, axisInk, true)
      if (horizontal) line(catX, t, catX, b, edge)
      else line(l, catY, r, catY, edge)
      if (catTitle) {
        if (horizontal) verticalTitle(catTitle, size)
        else label(catTitle, (l + r) / 2, b + size * 2.35, width)
      }
    }
  }

  const labels: (() => void)[] = []
  function dataLabel(g: Group, s: Series, p: Point, x: number, y: number, percent?: number) {
    const settings = [s.labels.get(p.index), get(s.node, 'dLbls'), get(g.node, 'dLbls')]
    if (!settings.some(Boolean) || labels.length >= 3000) return
    const show = (name: string) =>
      flag(
        settings.find((n) => get(n, name)),
        name,
      )
    if (show('delete')) return
    const pieces: string[] = []
    if (show('showSerName')) pieces.push(s.name)
    if (show('showCatName')) pieces.push(g.numeric ? formatted(p.x) : category(p.index))
    if (show('showVal'))
      pieces.push(
        formatted(
          p.raw,
          attr(settings.map((n) => get(n, 'numFmt')).find(Boolean), 'formatCode') ?? s.format,
          epoch,
        ),
      )
    if (show('showPercent') && percent != null) {
      const fmt = attr(settings.map((n) => get(n, 'numFmt')).find(Boolean), 'formatCode')
      pieces.push(formatted(percent, fmt?.includes('%') ? fmt : '0%'))
    }
    if (show('showBubbleSize')) pieces.push(String(p.size))
    const text =
      title(settings[0]) ||
      pieces.join(
        get(
          settings.find((n) => get(n, 'separator')),
          'separator',
        )?.textContent ?? ', ',
      )
    const rp = settings.map((n) => get(n, 'txPr', 'p', 'pPr', 'defRPr')).find(Boolean)
    if (text && x >= l - size && x <= r + size && y >= t - size && y <= b + size)
      labels.push(() =>
        label(
          text,
          Math.max(l, Math.min(r, x)),
          Math.max(t, Math.min(b, y)),
          width * 0.6,
          'center',
          num(rp, 'sz', Math.min(12, size) * 75) / 75,
          color(get(rp, 'solidFill'), theme, ink),
        ),
      )
  }

  function marker(
    s: Series,
    p: Point | undefined,
    x: number,
    y: number,
    defaultSymbol: string,
    limit = 50,
    autoSize = 6,
  ) {
    const spec = get(p?.node, 'marker') ?? get(s.node, 'marker')
    const explicit = val(spec, 'symbol')
    const symbol =
      explicit === 'auto'
        ? defaultSymbol === 'none'
          ? 'circle'
          : defaultSymbol
        : (explicit ?? defaultSymbol)
    if (symbol === 'none') return
    const radius = Math.min(
      limit,
      (Math.min(50, Math.max(0, num(get(spec, 'size'), 'val', autoSize))) * 2) / 3,
    )
    c.fillStyle = chartColor(spec, theme, s.line === 'transparent' ? s.color : s.line)
    c.strokeStyle = chartColor(spec, theme, c.fillStyle, true)
    c.lineWidth = 1.5
    c.beginPath()
    if (symbol === 'circle' || symbol === 'dot' || symbol === 'auto') c.arc(x, y, Math.max(0, radius), 0, tau)
    else if (symbol === 'square') c.rect(x - radius, y - radius, 2 * radius, 2 * radius)
    else if (symbol === 'plus' || symbol === 'x' || symbol === 'star') {
      c.save()
      c.translate(x, y)
      if (symbol === 'x') c.rotate(Math.PI / 4)
      c.moveTo(-radius, 0)
      c.lineTo(radius, 0)
      c.moveTo(0, -radius)
      c.lineTo(0, radius)
      c.restore()
    } else {
      const n = symbol === 'triangle' ? 3 : 4
      for (let i = 0; i < n; i++) {
        const a = (i * tau) / n
        c.lineTo(x + radius * Math.sin(a), y - radius * Math.cos(a))
      }
      c.closePath()
    }
    c.fill()
    c.stroke()
  }

  function pie(g: Group) {
    const radius = Math.min(width, height) * 0.44
    const hole = g.type === 'doughnut' ? clamp(num(get(g.node, 'holeSize'), 'val', 50) / 100) : 0
    const rings = g.type === 'doughnut' ? g.series : g.series.slice(0, 1)
    const step = (radius * (1 - hole)) / rings.length
    for (const [j, s] of rings.entries()) {
      let total = 0
      for (const p of s.points) if (p) total += Math.abs(p.raw)
      if (!total) continue
      let a = ((num(get(g.node, 'firstSliceAng'), 'val') - 90) * Math.PI) / 180
      const inner = radius * hole + j * step,
        outer = inner + step
      for (const p of s.points) {
        if (!p?.raw) continue
        const portion = Math.abs(p.raw) / total
        const end = a + portion * tau,
          mid = (a + end) / 2
        const explode = (radius * num(get(p.node, 'explosion') ?? get(s.node, 'explosion'), 'val')) / 100
        const x = (l + r) / 2 + explode * Math.cos(mid),
          y = (t + b) / 2 + explode * Math.sin(mid)
        c.beginPath()
        c.arc(x, y, outer, a, end)
        if (inner) c.arc(x, y, inner, end, a, true)
        else c.lineTo(x, y)
        c.closePath()
        c.fillStyle = pointColor(g, s, p.index)
        c.fill()
        c.lineWidth = 1
        c.strokeStyle = '#fff'
        c.stroke()
        const pos = val(get(s.node, 'dLbls') ?? get(g.node, 'dLbls'), 'dLblPos')
        const distance =
          pos === 'outEnd' ? outer + size : pos === 'inEnd' ? outer - size : inner + step * 0.65
        dataLabel(g, s, p, x + Math.cos(mid) * distance, y + Math.sin(mid) * distance, portion)
        a = end
      }
    }
  }

  function radar(g: Group) {
    const cx = (l + r) / 2,
      cy = (t + b) / 2,
      radius = Math.max(1, Math.min(width, height) * 0.5 - size * 1.35)
    const domain = scale(
      g.axis,
      g.series.flatMap((s) => s.points.map((p) => p?.raw ?? 0)),
      { zero: true, intervals: Math.max(2, Math.floor(radius / size)) },
    )
    function pos(i: number, f: number) {
      const a = (tau * i) / count
      return { x: cx + Math.sin(a) * radius * f, y: cy - Math.cos(a) * radius * f }
    }
    for (const tick of domain.ticks) {
      c.beginPath()
      for (let i = 0; i < count; i++) {
        const a = pos(i, domain.ratio(tick))
        c.lineTo(a.x, a.y)
      }
      c.closePath()
      c.strokeStyle = chartColor(get(g.axis, 'majorGridlines'), theme, gridInk, true)
      c.lineWidth = 1
      c.stroke()
    }
    for (let i = 0; i < count; i++) {
      const a = pos(i, 1),
        z = pos(i, 1 + (size * 0.82) / radius)
      line(cx, cy, a.x, a.y, gridInk)
      const side = (z.x - cx) / radius
      label(
        category(i),
        z.x,
        z.y,
        width * 0.2,
        Math.abs(side) < 0.3 ? 'center' : side > 0 ? 'left' : 'right',
        textSize(g.category, size * 0.85),
      )
    }
    if (!flag(g.axis, 'delete') && val(g.axis, 'tickLblPos') !== 'none') {
      const n = Math.min(textSize(g.axis, size * 0.75), (radius / Math.max(1, domain.ticks.length)) * 0.88)
      for (const tick of domain.ticks) {
        const y = cy - radius * domain.ratio(tick)
        labels.push(() =>
          label(formatted(tick, domain.format, epoch), cx - n * 0.65, y + n * 0.3, width * 0.24, 'right', n),
        )
      }
    }
    for (const s of g.series) {
      const kind = val(g.node, 'radarStyle')
      c.beginPath()
      let connected = false,
        gap = false
      for (const point of s.points) {
        if (!point) {
          if (blanks !== 'span') {
            connected = false
            gap = true
          }
          continue
        }
        const a = pos(point.index, clamp(domain.ratio(point.raw)))
        if (connected) c.lineTo(a.x, a.y)
        else c.moveTo(a.x, a.y)
        connected = true
      }
      if (!gap) c.closePath()
      c.strokeStyle = s.line
      c.lineWidth = 2
      c.stroke()
      if (kind === 'filled' && !gap) {
        c.save()
        c.globalAlpha = 0.55
        c.fillStyle = s.color
        c.fill()
        c.restore()
      }
      for (const point of s.points)
        if (point) {
          const a = pos(point.index, clamp(domain.ratio(point.raw)))
          marker(s, point, a.x, a.y, kind === 'marker' ? 'circle' : 'none')
          dataLabel(g, s, point, a.x, a.y - size)
        }
    }
  }

  const symbols: (() => void)[] = []
  c.save()
  c.beginPath()
  c.rect(l, t, width, height)
  c.clip()
  // Render filled areas before superimposed series, regardless of XML group order.
  const layer = (g: Group) => (g.type === 'area' ? 0 : g.type === 'bar' ? 1 : 2)
  for (const g of [...cartesian].sort((a, b) => layer(a) - layer(b))) {
    const domain = axes.get(g.axis)!
    const at = (i: number) => categoryRatio(i, g.category)
    const band = (g.horizontal ? height : width) / Math.max(count, 1)
    const gap = Math.max(0, num(get(g.node, 'gapWidth'), 'val', 150)) / 100
    const overlap = g.stacked ? 1 : Math.max(-1, Math.min(1, num(get(g.node, 'overlap'), 'val') / 100))
    const slots = g.series.length - (g.series.length - 1) * overlap
    const thickness = band / (gap + slots)
    const yOf = (v: number) => b - domain.ratio(v) * height
    if (g.type === 'stock') {
      const bars = get(g.node, 'upDownBars')
      for (let i = 0; i < count; i++) {
        const data = g.series.map((s) => s.points[i]?.raw)
        const [high, low, close] = data.slice(-3)
        if (high == null || low == null || close == null) continue
        const x = l + at(i) * width
        const open = data.length >= 4 ? data[data.length - 4] : undefined
        line(x, yOf(low), x, yOf(high), chartColor(get(g.node, 'hiLowLines'), theme, ink, true))
        if (open != null) {
          c.fillStyle = chartColor(
            get(bars, open <= close ? 'upBars' : 'downBars'),
            theme,
            open <= close ? '#fff' : ink,
          )
          const y = Math.min(yOf(open), yOf(close)),
            box = Math.max(1, Math.abs(yOf(open) - yOf(close)))
          c.fillRect(x - band * 0.25, y, band * 0.5, box)
          c.strokeStyle = ink
          c.strokeRect(x - band * 0.25, y, band * 0.5, box)
        } else line(x, yOf(close), x + band * 0.23, yOf(close), ink, 2)
      }
      continue
    }
    let maxBubble = 0
    if (g.type === 'bubble')
      for (const s of g.series)
        for (const p of s.points) if (p) maxBubble = Math.max(maxBubble, Math.abs(p.size))
    for (const [index, s] of g.series.entries()) {
      if (g.type === 'bar') {
        const offset = (index - (g.series.length - 1) / 2) * (1 - overlap) * thickness
        for (const p of s.points)
          if (p) {
            const start = clamp(domain.ratio(p.low)),
              end = clamp(domain.ratio(p.high))
            if ((start === end && p.raw !== 0) || !Number.isFinite(start + end)) continue
            const center = g.horizontal ? b - at(p.index) * height - offset : l + at(p.index) * width + offset
            const length = (end - start) * (g.horizontal ? width : height)
            const x = g.horizontal ? l + start * width : center - thickness / 2
            const y = g.horizontal ? center - thickness / 2 : b - start * height
            const dx = g.horizontal ? length : thickness,
              dy = g.horizontal ? thickness : -length
            const inverted = invertNegative(g, s, p)
            const fill =
              fillNode(get(p.node, 'spPr')) ?? (inverted ? undefined : fillNode(get(s.node, 'spPr')))
            c.save()
            c.translate(x + Math.min(0, dx), y + Math.min(0, dy))
            c.fillStyle = paint(c, theme, fill, Math.abs(dx), Math.abs(dy)) ?? pointColor(g, s, p.index)
            c.fillRect(0, 0, Math.abs(dx), Math.abs(dy))
            c.restore()
            const border = chartColor(
              p.node,
              theme,
              chartColor(s.node, theme, inverted ? s.color : 'transparent', true),
              true,
            )
            if (border !== 'transparent') {
              c.lineWidth = 1
              c.strokeStyle = border
              c.strokeRect(x, y, dx, dy)
            }
            const pos =
              val(get(s.node, 'dLbls') ?? get(g.node, 'dLbls'), 'dLblPos') ?? (g.stacked ? 'ctr' : 'outEnd')
            const sign = length < 0 ? -1 : 1
            const labelOffset =
              pos === 'ctr'
                ? length * 0.5
                : pos === 'inBase'
                  ? size * sign
                  : length + (pos === 'inEnd' ? -1 : 1) * sign * size
            dataLabel(
              g,
              s,
              p,
              g.horizontal ? x + labelOffset : center,
              g.horizontal ? center : y - labelOffset,
              g.percent ? p.high - p.low : undefined,
            )
          }
        continue
      }
      const logX = get(g.category, 'scaling', 'logBase'),
        logY = get(g.axis, 'scaling', 'logBase')
      const coords = s.points.map((p) =>
        p && !((logX && p.x <= 0) || (logY && p.high <= 0))
          ? {
              x: l + width * (g.numeric ? xDomain.get(g.category)!.ratio(p.x) : at(p.index)),
              y: yOf(p.high),
              p,
            }
          : undefined,
      )
      const scatter = val(g.node, 'scatterStyle') ?? 'lineMarker'
      const area = g.type === 'area' || g.type === 'surface'
      const path =
        area || g.type === 'line' || (g.type === 'scatter' && !['marker', 'none'].includes(scatter))
      if (path) {
        const smooth = flag(s.node, 'smooth', scatter.startsWith('smooth') && g.numeric)
        const segment: { x: number; y: number; p: Point }[] = []
        function flush() {
          if (!segment.length) return
          c.beginPath()
          c.moveTo(segment[0].x, segment[0].y)
          for (let i = 1; i < segment.length; i++) {
            const a = segment[i - 1],
              z = segment[i]
            if (smooth) c.bezierCurveTo((a.x + z.x) / 2, a.y, (a.x + z.x) / 2, z.y, z.x, z.y)
            else c.lineTo(z.x, z.y)
          }
          if (area) {
            for (let i = segment.length - 1; i >= 0; i--) c.lineTo(segment[i].x, yOf(segment[i].p.low))
            c.closePath()
            c.fillStyle = s.color
            c.fill()
          } else {
            c.lineJoin = 'round'
            c.strokeStyle = s.line
            c.lineWidth = Math.max(0.5, px(num(get(s.node, 'spPr', 'ln'), 'w', 24000)))
            c.stroke()
          }
          segment.length = 0
        }
        for (const point of coords) {
          if (point) segment.push(point)
          else if (blanks !== 'span') flush()
        }
        flush()
      }
      const symbol = defaultMarker(g, index)
      // Retain one draw pass per series rather than one closure per point.
      symbols.push(() => {
        for (const point of coords)
          if (point) {
            const { x, y, p } = point
            // Clip the series path at the plot, but draw the complete glyph for
            // centres on an axis. Explicitly excluded points remain invisible.
            if (x < l - 0.001 || x > r + 0.001 || y < t - 0.001 || y > b + 0.001) continue
            if (g.type === 'bubble') {
              if (p.size < 0 && !flag(g.node, 'showNegBubbles')) continue
              const fraction = Math.abs(p.size) / (maxBubble || 1)
              const factor = val(g.node, 'sizeRepresents') === 'w' ? fraction : Math.sqrt(fraction)
              const radius =
                Math.min(width, height) *
                0.145 *
                factor *
                clamp(num(get(g.node, 'bubbleScale'), 'val', 100) / 300) *
                3
              c.beginPath()
              c.arc(x, y, radius, 0, tau)
              c.fillStyle = pointColor(g, s, p.index)
              c.save()
              c.fill()
              c.restore()
              c.strokeStyle = s.line
              c.lineWidth = 1
              c.stroke()
            } else if (!area) marker(s, p, x, y, symbol, 50, g.type === 'scatter' ? 9 : 6)
            const pos = val(get(s.node, 'dLbls') ?? get(g.node, 'dLbls'), 'dLblPos')
            dataLabel(
              g,
              s,
              p,
              x + (pos === 'l' ? -size : pos === 'r' ? size : 0),
              y + (pos === 'b' ? size : pos === 'ctr' ? 0 : -size),
            )
          }
      })
    }
  }
  c.restore()
  for (const symbol of symbols) symbol()
  for (const group of groups) {
    if (circular(group)) pie(group)
    else if (group.type === 'radar') radar(group)
  }
  for (const render of axisLabels) render()
  for (const render of labels) render()
  c.restore()
  chartOverlay(page, pkg, space, theme, w, h)
}

// Chart DrawingML annotations are positioned in chart-relative coordinates.
function chartOverlay(page: PaintContext, pkg: Parts, space: Element, theme: Theme, w: number, h: number) {
  const id = rel(get(space, 'userShapes'))
  if (!id) return
  const base = pkg.paths.get(space.ownerDocument)!
  const drawing = pkg.xml(pkg.link(base, undefined, id))
  const c = page.canvas
  for (const anchor of children(drawing)) {
    const node = get(anchor, 'sp') ?? get(anchor, 'cxnSp')
    if (!node) continue
    const coordinate = (corner: string, key: string) => Number(get(anchor, corner, key)?.textContent ?? 0)
    const x = w * coordinate('from', 'x'),
      y = h * coordinate('from', 'y')
    const width = get(anchor, 'to') ? w * coordinate('to', 'x') - x : px(num(get(anchor, 'ext'), 'cx'))
    const height = get(anchor, 'to') ? h * coordinate('to', 'y') - y : px(num(get(anchor, 'ext'), 'cy'))
    if (!Number.isFinite(x + y + width + height) || width < 0 || height < 0) continue
    const pr = get(node, 'spPr')
    c.save()
    c.beginPath()
    c.rect(0, 0, w, h)
    c.clip()
    c.translate(x, y)
    const brush = paint(c, theme, fillNode(pr), width, height)
    const outline = stroke(c, theme, get(pr, 'ln'))
    for (const part of paths(pr, width, height, node.localName === 'cxnSp')) {
      if (part.fill && brush) {
        c.fillStyle = brush
        c.fill(part.path)
      }
      if (part.stroke && outline) c.stroke(part.path)
    }
    text(page, c, theme, [get(node, 'txBody')], [], get(node, 'style', 'fontRef'), width, height)
    c.restore()
  }
}
