import { attr, children, get, num, yes, type NodeRef, type Parts } from '../container/package.js'
import { accent, color, colorValue, fillNode, paint, tint } from '../drawing/style.js'
import { chartColor, formatted, scale } from './model.js'
import type { Extended } from './extended.js'
import type { Bounds, ChartContext } from './tools.js'
import { treeMap } from './treemap.js'

type Point = Extended['points'][number]
function textStyle(node: NodeRef) {
  const p = get(node, 'txPr', 'p')
  return get(p, 'pPr', 'defRPr') ?? get(p, 'endParaRPr')
}
function visible(axis: NodeRef) {
  return !yes(attr(axis, 'hidden')) && get(axis, 'tickLabels')
}

// Manual title and legend offsets are in inches from the automatic
// position, even when carried by an mp extension (§2.24.3.71).
function shift(node: Element) {
  const offset = node.getElementsByTagNameNS(node.namespaceURI, 'offset')[0]
  return { x: num(offset, 'left') * 96, y: num(offset, 'top') * 96 }
}

// MS-ODRAWXML §2.8.3.7. Each chart element can inherit text size
// and ink independently from its style entry and its own text body.
function elementText(
  ctx: ChartContext,
  style: NodeRef,
  key: string,
  node: NodeRef,
  fallback: number,
) {
  const entry = get(style, key)
  const rich = get(node, 'tx', 'rich', 'p')
  const defaults = get(entry, 'defRPr')
  const para = get(node, 'txPr', 'p')
  const fonts = [
    get(rich, 'r', 'rPr'),
    get(rich, 'pPr', 'defRPr'),
    key === 'title' ? get(para, 'r', 'rPr') : undefined,
    get(para, 'pPr', 'defRPr'),
    get(para, 'endParaRPr'),
    defaults,
  ]
  const rp = fonts.find((f) => get(f, 'latin') || attr(f, 'i') !== undefined) ?? fonts.find(Boolean)
  const source = (key: string) => fonts.find((f) => attr(f, key) !== undefined)
  const sz = source('sz')
  const n = Math.max(5, Math.min(120, num(sz, 'sz', fallback * 75) / 75))
  const bold = yes(attr(source('b'), 'b'))
  const fill = fonts.map((f) => get(f, 'solidFill')).find(Boolean)
  const ref = get(entry, 'fontRef')
  const index = attr(ref, 'idx')
  const font =
    index === 'major' || index === 'minor'
      ? { family: index === 'major' ? '+mj-lt' : '+mn-lt' }
      : undefined
  const text = color(fill, ctx.theme, color(ref, ctx.theme, ctx.ink))
  const measure = (s: string, size = n) => ctx.measure(s, size, bold, rp, font)
  const draw = (
    s: string,
    x: number,
    y: number,
    limit: number,
    align: 'left' | 'right' | 'center',
    size = n,
  ) => ctx.label(s, x, y, limit, align, size, text, bold, rp, font)
  return { rp, n, bold, text, fill, font, measure, draw }
}

function aligned(n: Element, room: number) {
  const mode = attr(n, 'align')
  return mode === 'min' ? 0 : mode === 'max' ? room : room / 2
}

// A legend consumes space along the selected side unless it overlays the plot.
function bounds(
  ctx: ChartContext,
  plot: Extended,
  colors: string[],
  style: NodeRef,
  front: (() => void)[],
) {
  const { w, h, size, chart, c } = ctx
  // The chart frame keeps a six-point inset even on slides with
  // enlarged default text. Small frames still need room for the data.
  const margin = Math.min(8, size * 0.6, w / 12, h / 12)
  let l = margin,
    r = w - margin,
    t = margin,
    b = h - margin
  const title = get(chart, 'title')
  if (title && plot.heading) {
    const heading = elementText(ctx, style, 'title', title, Math.min((14 * 4) / 3, size * 1.4))
    const n = Math.min(h / 4, heading.n)
    const bottom = attr(title, 'pos') === 'b'
    const width = Math.min(r - l, heading.measure(plot.heading, n))
    const move = shift(title)
    const x = l + aligned(title, r - l - width) + move.x
    const y = (bottom ? b - n * 0.6 : t + n * 0.6) + move.y
    const draw = () => heading.draw(plot.heading, x, y, width, 'left', n)
    const overlay = yes(attr(title, 'overlay'))
    if (overlay || move.x || move.y) front.push(draw)
    else draw()
    if (!overlay) {
      if (bottom) b -= n * 1.5
      else t += n * 1.5
    }
  }
  const legend = get(chart, 'legend')
  if (!legend) return { l, r, t, b }
  const entries =
    plot.layout === 'waterfall'
      ? ['Increase', 'Decrease', 'Total']
      : plot.layout === 'funnel'
        ? [plot.name]
        : plot.groups
  const side = attr(legend, 'pos') ?? 'r'
  const vertical = side === 'r' || side === 'l'
  const legendText = elementText(ctx, style, 'legend', legend, Math.min(size, 16))
  const n = legendText.n
  const available = vertical ? b - t : r - l
  const pitch = available / entries.length
  if (pitch < n) return { l, r, t, b }
  // Legend swatches have their own size. Leave the same gap between
  // a key and its label when an element style enlarges the font.
  const key = Math.min(8, n * 0.8)
  const gap = Math.min(5, n * 0.4)
  const widths = entries.map((s) => legendText.measure(s) + key + 3 * gap)
  const span = vertical ? Math.min(n * 1.4, pitch) : 0
  const width = Math.min(Math.max(...widths), 0.4 * (r - l))
  const totalWidth = widths.reduce((sum, entry) => sum + entry, 0)
  const factor = Math.min(1, available / totalWidth)
  const start = aligned(
    legend,
    available - (vertical ? span * entries.length : totalWidth * factor),
  )
  const move = shift(legend)
  // A top legend sits between the heading and data. At the bottom
  // allow one text row plus padding around the swatch.
  const strip = side === 't' ? n * 3.2 : Math.max(n * 1.8, key * 4.5)
  const center = side === 't' ? t + n * 1.3 : b - strip * 0.42
  const left = side === 'l' ? l : r - width
  const origin = l
  const draw = () => {
    let pos = start
    for (const [i, name] of entries.entries()) {
      const length = vertical ? width : widths[i] * factor
      const x = (vertical ? left : origin + pos) + move.x
      const y = (vertical ? t + pos + span / 2 : center) + move.y
      c.fillStyle = colors[i % colors.length]
      c.fillRect(x, y - key / 2, key, key)
      legendText.draw(name, x + key + gap, y, length - key - gap - 1, 'left')
      pos += vertical ? span : length
    }
  }
  const overlay = yes(attr(legend, 'overlay'))
  if (overlay || move.x || move.y) front.push(draw)
  else draw()
  if (!overlay) {
    if (side === 't') t += strip
    else if (side === 'b') b -= strip
    else if (side === 'l') l += width + 4
    else r -= width + 4
  }
  return { l, r, t, b }
}

// Chart color styles supply a sequence of theme or literal colors.
// Resolve that sequence once before applying series and point overrides.
function stylePart(ctx: ChartContext, pkg: Parts, type: 'chartStyle' | 'chartColorStyle') {
  const path = pkg.paths?.get(ctx.space.ownerDocument)
  if (!path) return
  try {
    const style = pkg.link(path, type)
    if (style) return pkg.xml(style)
  } catch {
    // A malformed optional style leaves theme defaults in effect.
  }
}
function palette(ctx: ChartContext, plot: Extended, pkg: Parts) {
  const { theme, space } = ctx
  const colors = stylePart(ctx, pkg, 'chartColorStyle')
  const entries = children(colors)
    .filter((n) => n.localName.endsWith('Clr'))
    .slice(0, 64)
  const method = attr(colors, 'meth') ?? 'cycle'
  const roles = plot.layout === 'treemap' ? plot.groups.length : plot.layout === 'waterfall' ? 3 : 1
  const count = Math.min(64, Math.max(1, roles))
  // Each variation contributes one full pass through the base colors.
  // The chart can then override a color slot for all points sharing it.
  const variations = children(colors, 'variation')
  const overrides = new Map(
    children(get(space, 'fmtOvrs'), 'fmtOvr').map((node) => [num(node, 'idx', -1), node]),
  )
  const start =
    plot.layout === 'funnel' ? Math.max(0, Math.trunc(num(plot.series, 'formatIdx'))) : 0
  return Array.from({ length: count }, (_, i) => {
    const slot = start + i
    const index = method.startsWith('within') ? 0 : slot
    let base = accent(theme, index)
    if (entries.length) {
      const turn = Math.floor(index / entries.length)
      const variation = variations.length ? variations[turn % variations.length] : undefined
      base = colorValue(entries[index % entries.length], theme, base, variation)
    }
    if (count > 1 && method.includes('Linear')) {
      const tone = ((i + 0.5) / count - 0.5) * (method.endsWith('Reversed') ? -1 : 1)
      base = tint(base, 1 - Math.abs(tone), tone < 0 ? 0 : 1) + base.slice(7)
    }
    return chartColor(plot.series, theme, chartColor(overrides.get(slot), theme, base))
  })
}

// Display units affect tick text, never the values or their geometry.
const divisors = new Map([
  ['hundreds', 1e2],
  ['thousands', 1e3],
  ['tenThousands', 1e4],
  ['hundredThousands', 1e5],
  ['millions', 1e6],
  ['tenMillions', 1e7],
  ['hundredMillions', 1e8],
  ['billions', 1e9],
  ['trillions', 1e12],
  ['percentage', 0.01],
])

export function paintExtended(ctx: ChartContext, plot: Extended, pkg: Parts) {
  const colors = palette(ctx, plot, pkg)
  const style = stylePart(ctx, pkg, 'chartStyle')
  // Shifted or overlapping decorations may cross the plot surface.
  const front: (() => void)[] = []
  const box = bounds(ctx, plot, colors, style, front)
  drawPlot(ctx, plot, colors, style, box)
  for (const draw of front) draw()
}

function drawPlot(
  ctx: ChartContext,
  plot: Extended,
  colors: string[],
  styles: NodeRef,
  box: Bounds,
) {
  const { theme, c, size } = ctx
  const { points, count, cat, value, props } = plot
  const { r } = box
  let { l, t, b } = box
  if (!(l < r && t < b)) return
  const area = get(ctx.chart, 'plotArea')
  const bg = paint(
    c,
    theme,
    fillNode(get(area, 'plotAreaRegion', 'plotSurface', 'spPr')) ?? fillNode(get(area, 'spPr')),
    r - l,
    b - t,
  )
  if (bg) {
    c.fillStyle = bg
    c.fillRect(l, t, r - l, b - t)
  }
  const bar = (point: Point, ordinal: number, x: number, y: number, w: number, h: number) => {
    c.fillStyle = chartColor(point.node, theme, colors[ordinal % colors.length])
    if (w > 0 && h > 0) c.fillRect(x, y, w, h)
  }
  const base = elementText(ctx, styles, 'dataLabel', plot.labels, Math.min(size, (14 * 4) / 3))
  const label = (p: Point, x: number, y: number, width: number, height: number, inner: boolean) => {
    if (!p.label) return
    const style = textStyle(p.item)
    const n = Math.min(120, Math.max(5, num(style, 'sz', base.n * 75) / 75))
    if (height < n || width < n / 2) return
    const fill = color(get(style, 'solidFill') ?? base.fill, theme, inner ? '#fff' : base.text)
    const corner =
      plot.layout === 'treemap' &&
      (attr(p.item, 'pos') ?? attr(plot.labels, 'pos') ?? 'inEnd') === 'inEnd'
    if (corner) {
      const inset = Math.min(n * 0.4, width / 6, (height - n) / 2)
      x += inset - width / 2
      y += (height - n) / 2 - inset
      width -= 2 * inset
    }
    ctx.label(
      p.label,
      x,
      y,
      width,
      corner ? 'left' : 'center',
      n,
      fill,
      attr(style, 'b') === undefined ? base.bold : yes(attr(style, 'b')),
      style ?? base.rp,
      base.font,
    )
  }
  if (plot.layout === 'treemap') return treeMap(ctx, plot, box, bar, label)
  const gap = Math.min(5, Math.max(0, num(get(cat, 'catScaling'), 'gapWidth', 0.25)))
  const category = visible(cat)
  const categories = elementText(ctx, styles, 'categoryAxis', cat, Math.min(size, 16))
  const n = categories.n
  if (plot.layout === 'funnel') {
    if (category) {
      const widest = points
        .slice(0, 512)
        .reduce((max, p) => Math.max(max, categories.measure(p.category)), 0)
      l += Math.min((r - l) * 0.35, widest + n * 0.7)
    }
    if (category) ctx.line(l, t, l, b, chartColor(cat, theme, '#d9d9d9', true))
    const stride = (b - t) / count
    const max = points.reduce((v, p) => Math.max(v, Math.abs(p.raw)), 0) || 1
    const h = stride / (1 + gap)
    for (const p of points) {
      const y = t + stride * (p.i + 0.5)
      const width = (r - l) * (Math.abs(p.raw) / max)
      bar(p, 0, (l + r - width) / 2, y - h / 2, width, h)
      if (category && stride >= n) categories.draw(p.category, l - 5, y, l - 6, 'right')
      label(p, (l + r) / 2, y, width - 2, h, true)
    }
    return
  }
  let sum = 0
  const steps = points.map((p) => {
    const start = p.total ? 0 : sum
    sum = start + p.raw
    return { p, start, end: sum }
  })
  const limits = steps.flatMap((step) => [step.start, step.end])
  if (category) b -= n * 1.9
  const numbers = elementText(ctx, styles, 'valueAxis', value, Math.min(size, 16))
  const tickSize = numbers.n
  const showValues = visible(value)
  if (showValues) t += tickSize * 0.5
  if (!(l < r && t < b)) return
  const intervals = Math.min(8, (b - t) / (tickSize * 2))
  // Leave room at automatic extrema for one outside label. An explicit
  // minimum or maximum still wins through the common scale function.
  const needed = points.some((p) => p.label) ? base.n * 1.2 : 0
  const padding = Math.max(0.05, Math.min(0.2, needed / Math.max(1, b - t - needed)))
  const domain = scale(value, limits, {
    zero: true,
    nearest: true,
    padding,
    intervals,
    format: attr(get(value, 'numFmt'), 'formatCode') ?? plot.format,
  })
  const divisor = divisors.get(attr(get(value, 'units'), 'unit') ?? '') ?? 1
  const tick = (x: number) => formatted(x / divisor, domain.format)
  if (showValues)
    l += Math.min(
      (r - l) / 3,
      Math.max(0, ...domain.ticks.map((v) => numbers.measure(tick(v)))) + tickSize * 0.7,
    )
  if (!(l < r && t < b)) return
  const y = (v: number) => b - (b - t) * Math.max(0, Math.min(1, domain.ratio(v)))
  const grid = get(value, 'majorGridlines')
  for (const v of domain.ticks) {
    if (grid && !yes(attr(value, 'hidden')))
      ctx.line(l, y(v), r, y(v), chartColor(grid, theme, '#ddd', true))
    if (showValues) numbers.draw(tick(v), l - 5, y(v), l - 6, 'right')
  }
  const stride = (r - l) / count
  const width = stride / (1 + gap)
  const connector = yes(attr(get(props, 'visibility'), 'connectorLines') ?? '1')
  for (const { p, start, end } of steps) {
    const x = l + stride * (p.i + 0.5)
    const low = y(start),
      high = y(end)
    const top = Math.min(low, high),
      height = Math.abs(low - high)
    bar(p, p.total ? 2 : p.raw < 0 ? 1 : 0, x - width / 2, top, width, height)
    if (connector && p.i + 1 < count)
      ctx.line(x + width / 2, high, x + stride - width / 2, high, '#999')
    if (category && stride >= n) categories.draw(p.category, x, b + n * 1.3, stride - 2, 'center')
    const pos = attr(p.item, 'pos') ?? attr(plot.labels, 'pos')
    const inside = pos === 'ctr' || pos === 'inBase' || pos === 'inEnd'
    const offset = (p.raw < 0 ? -1 : 1) * base.n * 0.65
    const center =
      pos === 'inBase'
        ? low - offset
        : pos === 'inEnd'
          ? high + offset
          : inside
            ? (low + high) / 2
            : high - offset
    // Outside data labels must fit between the step and the plot
    // boundary. In particular, a decrease to zero can touch the axis.
    const room = inside ? height : 2 * Math.min(center - t, b - center)
    label(p, x, center, stride - 2, room, inside)
  }
}
