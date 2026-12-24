import { pie3D } from './pie3d.js'
import { get, num } from '../container/package.js'
import { chartColor, flag, formatted, scale, val, type Group } from './model.js'
import { explosion, circular, tau, clamp, type ChartContext } from './tools.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'

export function paintRadial(ctx: ChartContext, plot: Plot, output: DataLabels) {
  for (const group of ctx.groups) {
    if (group.node.localName === 'pie3DChart') pie3D(ctx, plot, output, group)
    else if (circular(group)) pie(ctx, plot, output, group)
    else if (group.type === 'radar') radar(ctx, plot, output, group)
  }
}
function pie(ctx: ChartContext, plot: Plot, { ringLabels }: DataLabels, g: Group) {
  const { pointColor, c } = ctx
  const { l, r, t, b, width, height } = plot
  const hole = g.type === 'doughnut' ? clamp(num(get(g.node, 'holeSize'), 'val', 50) / 100) : 0
  const rings = g.type === 'doughnut' ? g.series : g.series.slice(0, 1)
  let extra = 0
  if (ctx.autoPlot)
    for (const s of rings) {
      for (const p of s.points) if (p?.raw) extra = Math.max(extra, explosion(s.node, p.node))
    }
  const radius = Math.min(width, height) * (ctx.autoPlot ? 0.5 / (1 + extra) : 0.44)
  const step = (radius * (1 - hole)) / rings.length
  for (const [j, s] of rings.entries()) {
    let total = 0
    for (const p of s.points) if (p) total += Math.abs(p.raw)
    if (!total) continue
    const label = ringLabels(g, s, total)
    let a = ((num(get(g.node, 'firstSliceAng'), 'val') - 90) * Math.PI) / 180
    const inner = radius * hole + j * step,
      outer = inner + step
    for (const p of s.points) {
      if (!p?.raw) continue
      const portion = Math.abs(p.raw) / total
      const end = a + portion * tau,
        mid = (a + end) / 2
      const explode = radius * explosion(s.node, p.node)
      const x = (l + r) / 2 + explode * Math.cos(mid),
        y = (t + b) / 2 + explode * Math.sin(mid)
      c.beginPath()
      c.arc(x, y, outer, a, end)
      if (inner) c.arc(x, y, inner, end, a, true)
      else c.lineTo(x, y)
      c.closePath()
      c.fillStyle = pointColor(g, s, p.index)
      c.fill()
      ctx.sliceOutline(s, p, true)
      const at = (d: number): [number, number] => [x + Math.cos(mid) * d, y + Math.sin(mid) * d]
      label(p, portion, at(inner), at(outer))
      a = end
    }
  }
}

function radar(ctx: ChartContext, plot: Plot, { dataLabel, labels }: DataLabels, g: Group) {
  const { size, count, c, theme, gridInk, line, label, category, textSize, epoch, blanks, marker } =
    ctx
  const { l, r, t, b, width, height } = plot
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
    const n = Math.min(
      textSize(g.axis, size * 0.75),
      (radius / Math.max(1, domain.ticks.length)) * 0.88,
    )
    for (const tick of domain.ticks) {
      const y = cy - radius * domain.ratio(tick)
      labels.push(() =>
        label(
          formatted(tick, domain.format, epoch),
          cx - n * 0.65,
          y + n * 0.3,
          width * 0.24,
          'right',
          n,
        ),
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
