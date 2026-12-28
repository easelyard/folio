import { attr, children, get, num, yes, type NodeRef, type Parts } from '../container/package.js'
import { accent, color, colorValue, fillNode, paint, tint } from '../drawing/style.js'
import { chartColor, formatted, scale } from './model.js'
import type { Extended } from './extended.js'
import type { ChartContext } from './tools.js'
import { treeMap } from './treemap.js'

type Point = Extended['points'][number]
function textStyle(node: NodeRef) {
  const p = get(node, 'txPr', 'p')
  return get(p, 'pPr', 'defRPr') ?? get(p, 'endParaRPr')
}
function visible(axis: NodeRef) {
  return !yes(attr(axis, 'hidden')) && get(axis, 'tickLabels')
}

function aligned(n: Element, room: number) {
  const mode = attr(n, 'align')
  return mode === 'min' ? 0 : mode === 'max' ? room : room / 2
}

// A legend consumes space along the selected side unless it overlays the plot.
function bounds(ctx: ChartContext, plot: Extended, colors: string[]) {
  const { w, h, size, chart, label, c, theme, ink, measure } = ctx
  const margin = Math.min(12, w / 12, h / 12)
  let l = margin,
    r = w - margin,
    t = margin,
    b = h - margin
  const title = get(chart, 'title')
  if (title && plot.heading) {
    const p = get(title, 'tx', 'rich', 'p')
    const rp = get(p, 'r', 'rPr') ?? get(p, 'pPr', 'defRPr') ?? textStyle(title)
    const n = Math.min(h / 4, Math.max(5, num(rp, 'sz', size * 90) / 75))
    const bottom = attr(title, 'pos') === 'b'
    const bold = yes(attr(rp, 'b'))
    const width = Math.min(r - l, measure(plot.heading, n, bold, rp))
    const x = l + aligned(title, r - l - width)
    label(
      plot.heading,
      x,
      bottom ? b - n / 2 : t + n / 2,
      width,
      'left',
      n,
      color(get(rp, 'solidFill'), theme, ink),
      bold,
      rp,
    )
    if (!yes(attr(title, 'overlay'))) {
      if (bottom) b -= n * 1.4
      else t += n * 1.4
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
  const rp = textStyle(legend)
  const n = ctx.textSize(legend, Math.min(size, 13))
  const bold = yes(attr(rp, 'b'))
  const text = color(get(rp, 'solidFill'), theme, ink)
  const available = vertical ? b - t : r - l
  const pitch = available / entries.length
  if (pitch < n) return { l, r, t, b }
  const widths = entries.map((s) => measure(s, n, bold, rp) + 1.5 * n)
  const span = vertical ? Math.min(n * 1.4, pitch) : 0
  const width = vertical
    ? Math.min(Math.max(...widths), 0.4 * (r - l))
    : Math.min(pitch, Math.max(...widths))
  const gap = vertical ? span : width
  const start = aligned(legend, available - gap * entries.length)
  const top = side === 't' ? t : b - n
  const left = side === 'l' ? l : r - width
  for (const [i, name] of entries.entries()) {
    const pos = start + gap * i
    const x = vertical ? left : l + pos
    const y = vertical ? t + pos + span / 2 : top + n / 2
    c.fillStyle = colors[i % colors.length]
    c.fillRect(x, y - n * 0.3, n * 0.6, n * 0.6)
    label(name, x + n, y, width - n - 1, 'left', n, text, bold, rp)
  }
  if (!yes(attr(legend, 'overlay'))) {
    if (side === 't') t += n * 1.5
    else if (side === 'b') b -= n * 1.5
    else if (side === 'l') l += width + 4
    else r -= width + 4
  }
  return { l, r, t, b }
}

// Chart color styles supply a sequence of theme or literal colors.
// Resolve that sequence once before applying series and point overrides.
function palette(ctx: ChartContext, plot: Extended, pkg: Parts) {
  const { theme, space } = ctx
  let colors: NodeRef
  const path = pkg.paths?.get(space.ownerDocument)
  if (path) {
    try {
      const style = pkg.link(path, 'chartColorStyle')
      if (style) colors = pkg.xml(style)
    } catch {
      // A malformed optional palette leaves theme colors in effect.
    }
  }
  const entries = children(colors)
    .filter((n) => n.localName.endsWith('Clr'))
    .slice(0, 64)
  const method = attr(colors, 'meth') ?? 'cycle'
  const roles = plot.layout === 'treemap' ? plot.groups.length : plot.layout === 'waterfall' ? 3 : 1
  const count = Math.min(64, Math.max(1, roles))
  const sources = entries.map((e, i) => colorValue(e, theme, accent(theme, i)))
  return Array.from({ length: count }, (_, i) => {
    const index = method.startsWith('within') ? 0 : i
    let base = sources.length ? sources[index % sources.length] : accent(theme, index)
    if (count > 1 && method.includes('Linear')) {
      const tone = ((i + 0.5) / count - 0.5) * (method.endsWith('Reversed') ? -1 : 1)
      base = tint(base, 1 - Math.abs(tone), tone < 0 ? 0 : 1) + base.slice(7)
    }
    return chartColor(plot.series, theme, base)
  })
}

export function paintExtended(ctx: ChartContext, plot: Extended, pkg: Parts) {
  const { theme, c, ink, size, measure } = ctx
  const { points, count, cat, value, props } = plot
  const colors = palette(ctx, plot, pkg)
  const box = bounds(ctx, plot, colors)
  const { r, t } = box
  let { l, b } = box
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
  const base = textStyle(plot.labels)
  const label = (p: Point, x: number, y: number, width: number, height: number, inner: boolean) => {
    if (!p.label) return
    const style = textStyle(p.item) ?? base
    const n = Math.min(120, Math.max(5, num(style, 'sz', size * 75) / 75))
    if (height < n || width < n / 2) return
    const fill = color(get(style, 'solidFill'), theme, inner ? '#fff' : ink)
    const corner =
      plot.layout === 'treemap' &&
      (!plot.labels || (attr(p.item, 'pos') ?? attr(plot.labels, 'pos')) === 'inEnd')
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
      yes(attr(style, 'b')),
      style,
    )
  }
  if (plot.layout === 'treemap') return treeMap(ctx, plot, box, bar, label)
  const gap = Math.min(5, Math.max(0, num(get(cat, 'catScaling'), 'gapWidth', 0.25)))
  const category = visible(cat)
  const n = ctx.textSize(cat, size)
  const catStyle = textStyle(cat)
  const catInk = color(get(catStyle, 'solidFill'), theme, ink)
  const bold = yes(attr(catStyle, 'b'))
  if (plot.layout === 'funnel') {
    if (category) {
      const widest = points
        .slice(0, 512)
        .reduce((max, p) => Math.max(max, measure(p.category, n, bold, catStyle)), 0)
      l += Math.min((r - l) * 0.35, widest + 6)
    }
    const stride = (b - t) / count
    const max = points.reduce((v, p) => Math.max(v, Math.abs(p.raw)), 0) || 1
    const h = stride / (1 + gap)
    for (const p of points) {
      const y = t + stride * (p.i + 0.5)
      const width = (r - l) * (Math.abs(p.raw) / max)
      bar(p, 0, (l + r - width) / 2, y - h / 2, width, h)
      if (category && stride >= n)
        ctx.label(p.category, l - 5, y, l - 6, 'right', n, catInk, bold, catStyle)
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
  const domain = scale(value, limits, {
    zero: true,
    intervals: Math.min(8, (b - t) / (size * 2)),
    format: attr(get(value, 'numFmt'), 'formatCode') ?? plot.format,
  })
  const tick = (x: number) => formatted(x, domain.format)
  if (category) b -= n * 1.6
  const tickSize = ctx.textSize(value, size)
  const valueStyle = textStyle(value)
  const valueInk = color(get(valueStyle, 'solidFill'), theme, ink)
  const showValues = visible(value)
  if (showValues)
    l += Math.min(
      (r - l) / 3,
      Math.max(0, ...domain.ticks.map((v) => measure(tick(v), tickSize))) + 6,
    )
  if (!(l < r && t < b)) return
  const y = (v: number) => b - (b - t) * Math.max(0, Math.min(1, domain.ratio(v)))
  const grid = get(value, 'majorGridlines')
  for (const v of domain.ticks) {
    if (grid && !yes(attr(value, 'hidden')))
      ctx.line(l, y(v), r, y(v), chartColor(grid, theme, '#ddd', true))
    if (showValues)
      ctx.label(
        tick(v),
        l - 5,
        y(v),
        l - 6,
        'right',
        tickSize,
        valueInk,
        yes(attr(valueStyle, 'b')),
        valueStyle,
      )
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
    if (category && stride >= n)
      ctx.label(p.category, x, b + n, stride - 2, 'center', n, catInk, bold, catStyle)
    const pos = attr(p.item, 'pos') ?? attr(plot.labels, 'pos')
    const inside = pos === 'ctr' || pos === 'inBase' || pos === 'inEnd'
    const offset = (p.raw < 0 ? -1 : 1) * size * 0.65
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
