import { get, num, px } from '../container/package.js'
import { accent, lineJoin } from '../drawing/style.js'
import { chartColor, flag, val, type Group, type Point } from './model.js'
import { tau, bubblePadding, clamp, type ChartContext } from './tools.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'

function stock(ctx: ChartContext, plot: Plot, g: Group) {
  const { line, theme, c, count, ink } = ctx
  const { l, b, width, height, categoryRatio, axes } = plot
  const domain = axes.get(g.axis)!
  const at = (i: number) => categoryRatio(i, g.category)
  const band = (g.horizontal ? height : width) / Math.max(count, 1)
  const yOf = (v: number) => b - domain.ratio(v) * height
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
}
function bars(ctx: ChartContext, plot: Plot, g: Group, { dataLabel }: DataLabels) {
  const { dataFill, size, count, theme, c, invertNegative } = ctx
  const { axes, categoryRatio, height, width, b, l } = plot
  const domain = axes.get(g.axis)!
  const at = (i: number) => categoryRatio(i, g.category)
  const slotsBetweenTicks = ctx.categoryPlot && !plot.between ? count - 1 : count
  const band = (g.horizontal ? height : width) / Math.max(slotsBetweenTicks, 1)
  const gap = Math.max(0, num(get(g.node, 'gapWidth'), 'val', 150)) / 100
  const overlap = g.stacked
    ? 1
    : Math.max(-1, Math.min(1, num(get(g.node, 'overlap'), 'val') / 100))
  const slots = g.series.length - (g.series.length - 1) * overlap
  const thickness = band / (gap + slots)
  const reverseCluster = g.horizontal && val(get(g.category, 'scaling'), 'orientation') === 'maxMin'
  for (const [index, s] of g.series.entries()) {
    const offset = (index - (g.series.length - 1) / 2) * (1 - overlap) * thickness
    for (const p of s.points)
      if (p) {
        const start =
            plot.flat && !g.stacked && g.category === plot.cat && g.axis === plot.first.axis
              ? plot.base
              : clamp(domain.ratio(p.low)),
          end = clamp(domain.ratio(p.high))
        if ((start === end && p.raw !== 0) || !Number.isFinite(start + end)) continue
        const center = g.horizontal
          ? b - at(p.index) * height + (reverseCluster ? offset : -offset)
          : l + at(p.index) * width + offset
        const length = (end - start) * (g.horizontal ? width : height)
        const x = g.horizontal ? l + start * width : center - thickness / 2
        const y = g.horizontal ? center - thickness / 2 : b - start * height
        const dx = g.horizontal ? length : thickness,
          dy = g.horizontal ? thickness : -length
        const inverted = invertNegative(g, s, p)
        c.save()
        c.translate(x + Math.min(0, dx), y + Math.min(0, dy))
        c.fillStyle = dataFill(g, s, p.index, Math.abs(dx), Math.abs(dy))
        c.fillRect(0, 0, Math.abs(dx), Math.abs(dy))
        c.restore()
        const border = chartColor(
          p.node,
          theme,
          chartColor(s.node, theme, inverted ? '#000000' : 'transparent', true),
          true,
        )
        if (border !== 'transparent') {
          c.lineWidth = 1
          c.strokeStyle = border
          c.strokeRect(x, y, dx, dy)
        }
        const pos =
          val(get(s.node, 'dLbls') ?? get(g.node, 'dLbls'), 'dLblPos') ??
          (g.stacked ? 'ctr' : 'outEnd')
        const sign = length < 0 ? -1 : 1
        const labelOffset = ctx.worksheet
          ? 0
          : pos === 'ctr'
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
          ctx.worksheet ? { length } : undefined,
        )
      }
  }
}

function plotPoints(
  ctx: ChartContext,
  plot: Plot,
  g: Group,
  { dataLabel }: DataLabels,
  symbols: (() => void)[],
) {
  const { pointColor, size, blanks, c, marker, defaultMarker } = ctx
  const { axes, categoryRatio, xDomain, l, r, b, t, width, height } = plot
  const domain = axes.get(g.axis)!
  const at = (i: number) => categoryRatio(i, g.category)
  const yOf = (v: number) => b - domain.ratio(v) * height
  let maxBubble = 0
  if (g.type === 'bubble')
    for (const s of g.series)
      for (const p of s.points) if (p) maxBubble = Math.max(maxBubble, Math.abs(p.size))
  // The outer plot and a six-point margin on each side include both radii.
  const padding = bubblePadding(g)
  const bubbleRadius = plot.bubbleLength && (plot.bubbleLength * padding) / (1 + 2 * padding)
  for (const [index, s] of g.series.entries()) {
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
    const varied = g === ctx.variedLine
    const scatter = val(g.node, 'scatterStyle') ?? 'lineMarker'
    const area = g.type === 'area' || g.type === 'surface'
    const path =
      area || g.type === 'line' || (g.type === 'scatter' && !['marker', 'none'].includes(scatter))
    if (path) {
      const smooth = flag(s.node, 'smooth', scatter.startsWith('smooth') && g.numeric)
      const segment: { x: number; y: number; p: Point }[] = []
      function flush() {
        if (!segment.length) return
        if (!area) {
          const stroke = get(s.node, 'spPr', 'ln')
          lineJoin(c, [stroke])
          c.lineWidth = Math.max(0.5, px(num(stroke, 'w', 24000)))
        }
        c.beginPath()
        c.moveTo(segment[0].x, segment[0].y)
        for (let i = 1; i < segment.length; i++) {
          const a = segment[i - 1],
            z = segment[i]
          if (smooth) c.bezierCurveTo((a.x + z.x) / 2, a.y, (a.x + z.x) / 2, z.y, z.x, z.y)
          else c.lineTo(z.x, z.y)
          // A varied segment takes the color of its destination point.
          if (varied) {
            c.strokeStyle = ctx.lineColor(s, z.p.index)
            c.stroke()
            c.beginPath()
            c.moveTo(z.x, z.y)
          }
        }
        if (area) {
          for (let i = segment.length - 1; i >= 0; i--)
            c.lineTo(segment[i].x, yOf(segment[i].p.low))
          c.closePath()
          c.fillStyle = ctx.dataFill(g, s)
          c.fill()
        } else if (!varied) {
          c.strokeStyle = s.line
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
    const symbol = defaultMarker(g, g.type === 'line' ? s.ordinal : index)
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
              bubbleRadius == null
                ? Math.min(width, height) *
                  0.145 *
                  factor *
                  clamp(num(get(g.node, 'bubbleScale'), 'val', 100) / 300) *
                  3
                : factor * bubbleRadius
            c.beginPath()
            c.arc(x, y, radius, 0, tau)
            c.fillStyle = pointColor(g, s, p.index)
            c.save()
            c.fill()
            c.restore()
            c.strokeStyle = s.line
            c.lineWidth = 1
            c.stroke()
          } else if (varied)
            marker(s, p, x, y, defaultMarker(g, p.index), 50, 6, accent(ctx.theme, p.index))
          else if (!area)
            marker(s, p, x, y, symbol, 50, g.type === 'scatter' && !ctx.presentation ? 9 : 6)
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

export function paintCartesian(ctx: ChartContext, plot: Plot, output: DataLabels) {
  const { c } = ctx
  const { l, t, width, height, cartesian } = plot
  const symbols: (() => void)[] = []
  c.save()
  c.beginPath()
  c.rect(l, t, width, height)
  c.clip()
  // Render filled areas before superimposed series, regardless of XML group order.
  const layer = (g: Group) => (g.type === 'area' ? 0 : g.type === 'bar' ? 1 : 2)
  for (const g of [...cartesian].sort((a, b) => layer(a) - layer(b))) {
    if (g.type === 'stock') stock(ctx, plot, g)
    else if (g.type === 'bar') bars(ctx, plot, g, output)
    else plotPoints(ctx, plot, g, output, symbols)
  }
  c.restore()
  for (const symbol of symbols) symbol()
}
