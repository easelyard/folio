import { color, fillNode, lineJoin, stroke } from '../drawing/style.js'
import { attr, get, num, px, yes, type NodeRef } from '../container/package.js'
import { flag, formatted, scale, val, type Group, type Series } from './model.js'
import { tau, clamp, type ChartContext } from './tools.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'

// Use the same defaults as line charts, including for the legend key.
// A partial line style can supply a dash or width without its own ink.
function radarStroke(ctx: ChartContext, node: NodeRef, ink: string, width = 12700) {
  const { c, theme, w, h } = ctx
  const ln = get(node, 'spPr', 'ln')
  c.save()
  if (!ln) lineJoin(c, [])
  if (!ln || stroke(c, theme, w, h, ln)) {
    if (!fillNode(ln)) c.strokeStyle = ink
    if (attr(ln, 'w') == null) {
      c.lineWidth = px(width)
      if (ln && get(ln, 'prstDash')) c.setLineDash(c.getLineDash().map((n) => n * c.lineWidth))
    }
    c.stroke()
  }
  c.restore()
}

export function radarSeriesStroke(ctx: ChartContext, s: Series) {
  radarStroke(ctx, s.node, s.line, 24000)
}

function radarAxis(ctx: ChartContext, axis: NodeRef) {
  const local = get(axis, 'txPr', 'p', 'pPr', 'defRPr') ?? get(axis, 'txPr', 'p', 'endParaRPr')
  const root = get(ctx.space, 'txPr', 'p', 'pPr', 'defRPr')
  const rp = local ?? root
  const visible = !!axis && !flag(axis, 'delete')
  const size = ctx.textSize(axis, ctx.size)
  const bold = yes(attr(rp, 'b') ?? attr(root, 'b'))
  const ink = color(get(rp, 'solidFill'), ctx.theme, ctx.ink)
  return {
    visible,
    size,
    labels: visible && val(axis, 'tickLblPos') !== 'none' && !get(rp, 'noFill'),
    measure: (text: string) => ctx.measure(text, size, bold, rp),
    draw(text: string, x: number, y: number, limit: number, align: 'center' | 'left' | 'right') {
      ctx.label(text, x, y, limit, align, size, ink, bold, rp)
    },
  }
}

export function radar(ctx: ChartContext, plot: Plot, { dataLabel, labels }: DataLabels, g: Group) {
  const { size, count, c, gridInk, category, epoch, blanks, marker } = ctx
  if (!count) return
  const { l, r, t, b, width, height } = plot
  const cx = (l + r) / 2,
    cy = (t + b) / 2
  const cat = radarAxis(ctx, g.category),
    value = radarAxis(ctx, g.axis)
  // Keep automatic scale selection independent of the perimeter label fit.
  const span = Math.max(1, Math.min(width, height) * 0.5 - size * 1.35)
  const domain = scale(
    g.axis,
    g.series.flatMap((s) => s.points.map((p) => p?.raw ?? 0)),
    { zero: true, intervals: Math.max(2, Math.floor(span / size)) },
  )
  const gap = cat.size * 0.35
  const skip = Math.max(1, Math.floor(num(get(g.category, 'tickLblSkip'), 'val', 1)))
  const names = []
  let radius = Math.min(width, height - (value.labels ? value.size : 0)) / 2
  // Fit each outward-facing label against both plot edges. Diagonal
  // spokes use only their projected share of the available radius.
  for (let i = 0; cat.labels && i < count && names.length < 8000; i += skip) {
    const angle = (tau * i) / count
    const dx = Math.sin(angle),
      dy = -Math.cos(angle)
    const side = Math.abs(dx) < 0.3 ? 0 : Math.sign(dx)
    const text = category(i)
    const limit = Math.min(cat.measure(text), side ? width / 3 : width)
    // The outermost value label is centered on the top vertex.
    const tick = i === 0 && value.labels ? value.size / 2 : 0
    const inset = side ? gap : Math.max(gap, tick) + cat.size / 2
    if (Math.abs(dx) > Number.EPSILON)
      radius = Math.min(radius, (width / 2 - (side ? limit : limit / 2)) / Math.abs(dx) - inset)
    if (dy) radius = Math.min(radius, (height - cat.size) / 2 / Math.abs(dy) - inset)
    names.push({ text, limit, dx, dy, side, inset })
  }
  radius = Math.max(1, radius)
  function pos(i: number, f: number) {
    const a = (tau * i) / count
    return { x: cx + Math.sin(a) * radius * f, y: cy - Math.cos(a) * radius * f }
  }
  function ring(f: number) {
    for (let i = 0; i < count; i++) {
      const a = pos(i, f)
      if (i) c.lineTo(a.x, a.y)
      else c.moveTo(a.x, a.y)
    }
    c.closePath()
  }
  const rings = get(g.axis, 'majorGridlines'),
    spokes = get(g.category, 'majorGridlines')
  if (value.visible && rings) {
    for (const tick of domain.ticks) {
      c.beginPath()
      ring(domain.ratio(tick))
      radarStroke(ctx, rings, gridInk)
    }
  }
  if (cat.visible && spokes) {
    c.beginPath()
    for (let i = 0; i < count; i++) {
      const a = pos(i, 1)
      c.moveTo(cx, cy)
      c.lineTo(a.x, a.y)
    }
    radarStroke(ctx, spokes, gridInk)
  }
  if (cat.visible && get(g.category, 'spPr', 'ln')) {
    c.beginPath()
    ring(1)
    radarStroke(ctx, g.category, gridInk)
  }
  if (value.visible && get(g.axis, 'spPr', 'ln')) {
    c.beginPath()
    c.moveTo(cx, cy)
    c.lineTo(cx, cy - radius)
    radarStroke(ctx, g.axis, gridInk)
  }
  for (const { text, limit, dx, dy, side, inset } of names) {
    const x = cx + dx * (radius + inset),
      y = cy + dy * (radius + inset)
    const reach = side ? width / 2 - Math.abs(x - cx) : width - 2 * Math.abs(x - cx)
    cat.draw(
      text,
      x,
      y,
      Math.min(limit, reach),
      side === 0 ? 'center' : side > 0 ? 'left' : 'right',
    )
  }
  if (value.labels) {
    const high = val(g.axis, 'tickLblPos') === 'high'
    const offset = Math.min(width / 4, value.size)
    const x = cx + (high ? offset : -offset)
    for (const tick of domain.ticks) {
      const y = cy - radius * domain.ratio(tick)
      const text = formatted(tick, domain.format, epoch)
      labels.push(() => value.draw(text, x, y, width / 2 - offset, high ? 'left' : 'right'))
    }
  }
  const kind = val(g.node, 'radarStyle')
  for (const [index, s] of g.series.entries()) {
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
    if (kind === 'filled' && !gap && s.color !== 'transparent') {
      c.save()
      c.globalAlpha = 0.55
      c.fillStyle = s.color
      c.fill()
      c.restore()
    }
    if (kind !== 'filled' || get(s.node, 'spPr', 'ln')) radarSeriesStroke(ctx, s)
    const symbol = ctx.defaultMarker(g, index)
    for (const point of s.points)
      if (point) {
        const a = pos(point.index, clamp(domain.ratio(point.raw)))
        marker(s, point, a.x, a.y, symbol)
        dataLabel(g, s, point, a.x, a.y - size)
      }
  }
}
