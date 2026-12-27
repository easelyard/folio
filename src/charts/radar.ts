import { color, fillNode, lineJoin, stroke } from '../drawing/style.js'
import { attr, get, num, px, yes, type NodeRef } from '../container/package.js'
import { flag, formatted, scale, val, type Group, type Series } from './model.js'
import { tau, clamp, pt, type ChartContext } from './tools.js'
import { classicTicks, wrapWords } from './wrapping.js'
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

// Even with kerning disabled, a browser can shape several letters
// into one ligature. Slide spokes use individual Latin advances.
function spokeMeasure(measure: (text: string) => number) {
  const widths = new Map<string, number>()
  return (text: string) => {
    if (/[^\x20-\x7e]/.test(text) || text.length > 4096) return measure(text)
    let width = 0
    for (const letter of text) {
      if (!widths.has(letter)) widths.set(letter, measure(letter))
      width += widths.get(letter)!
    }
    return width
  }
}

// A spoke label fits one quarter of the plot width. Break long
// words only between whole graphemes and keep the last line intact.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
function spokeLines(text: string, width: number, measure: (s: string) => number) {
  if (text.length > 4096 || measure(text) <= width) return [text]
  return wrapWords(text, width, 8, measure).flatMap((line) => {
    if (measure(line) <= width) return [line]
    const lines: string[] = []
    let start = 0,
      advance = 0
    for (const { index, segment } of graphemes.segment(line)) {
      const next = measure(segment)
      if (index !== start && advance + next > width) {
        lines.push(line.slice(start, index))
        start = index
        if (lines.length >= 7) break
        advance = 0
      }
      advance += next
    }
    return [...lines, line.slice(start)]
  })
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
  const half = Math.min(width, height) / 2
  const outer =
    plot.classic && ctx.measuredLayout ? classicTicks(ctx, g.category, cat.size) : undefined
  const valueCell = outer ? classicTicks(ctx, g.axis, value.size).cell : value.size
  // The preliminary spoke reaches five points into the plot margin.
  // Each value label uses a line cell plus ten percent clearance.
  const fit = () => Math.max(2, Math.floor((half + 5 * pt) / (1.1 * valueCell)))
  const domain = scale(
    g.axis,
    g.series.flatMap((s) => s.points.map((p) => p?.raw ?? 0)),
    outer
      ? {
          padding: 0,
          slide: { category: true, fit },
        }
      : { zero: true, intervals: Math.max(2, Math.floor(Math.max(1, half - size * 1.35) / size)) },
  )
  const gap = outer ? outer.cell / 4 : cat.size * 0.35
  const measure = outer ? spokeMeasure(cat.measure) : cat.measure
  const skip = Math.max(1, Math.floor(num(get(g.category, 'tickLblSkip'), 'val', 1)))
  const names = []
  let radius = Math.min(width, height - (value.labels ? value.size : 0)) / 2
  let widest = 0,
    budget = 8000
  for (let i = 0; cat.labels && i < count && budget > 0; i += skip) {
    const angle = (tau * i) / count
    const dx = Math.sin(angle),
      dy = -Math.cos(angle)
    const side = Math.abs(dx) < 0.3 ? 0 : Math.sign(dx)
    const text = category(i)
    const lines = outer ? spokeLines(text, width / 4, measure) : [text]
    budget -= lines.length
    const limit = Math.min(Math.max(...lines.map(measure)), side ? width / 3 : width)
    widest = Math.max(widest, limit)
    const tick = i === 0 && value.labels ? value.size / 2 : 0
    const inset = side
      ? gap
      : outer
        ? (outer.cell + outer.gap) / 2
        : Math.max(gap, tick) + cat.size / 2
    if (!outer) {
      // Legacy charts fit each label to its spoke's projected reach.
      if (Math.abs(dx) > Number.EPSILON)
        radius = Math.min(radius, (width / 2 - (side ? limit : limit / 2)) / Math.abs(dx) - inset)
      if (dy) radius = Math.min(radius, (height - cat.size) / 2 / Math.abs(dy) - inset)
    }
    names.push({ lines, limit, dx, dy, side, inset })
  }
  if (outer) {
    // Slide charts use the widest label on both sides. Vertical cells
    // may use the outer plot margin and at most half the free height.
    const { cell } = outer
    const xInset = cat.labels ? widest + gap - 3 * pt : 0
    const yInset = cat.labels
      ? outer.depth(Math.min(2 * cell - 6 * pt, (height - cell) / 2)) / 2
      : value.labels
        ? valueCell / 2 - 6 * pt
        : 0
    radius = Math.min(half, width / 2 - xInset, height / 2 - yInset)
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
  for (const { lines, limit, dx, dy, side, inset } of names) {
    const x = cx + dx * (radius + inset),
      y = cy + dy * (radius + inset)
    const reach = side ? width / 2 - Math.abs(x - cx) : width - 2 * Math.abs(x - cx)
    for (const [idx, text] of lines.entries())
      cat.draw(
        text,
        x,
        y + (idx - (lines.length - 1) / 2) * (outer?.cell ?? 0),
        Math.min(limit, reach + (outer ? 3 * pt : 0)),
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
